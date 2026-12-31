// The motor pool: one ARGALI, and STORK that carries it. While the ship is down
// the two of them stay in orbit; the player shows a place on the ground, and the
// hoist brings the machine there, comes for it when it is stuck, and takes it
// home when the ship leaves. Everything the game asks of them goes through here.
import * as THREE from 'three';
import { loadKit, Argali, Stork } from './model.js';
import { Chassis, AXLES, RADIUS, TRACK, BUMP, DROOP, MASS } from './chassis.js';
import { DOCK } from './dock.js';
import { GroundPatch, RELAY } from './patch.js';
import { setDown, pickUp, deliveryPose, inbound, HANDOVER, LIFTED, FALL } from './delivery.js';
import { shipOverCar } from './ship-contact.js';
import { Pilot } from './pilot.js';
import { Ride } from './ride.js';
import { rumble } from '../gamepad.js';
import { EYE, seatedIn } from './seat.js';
import { Marker } from './marker.js';
import { WheelDust } from './dust.js';
import { Ruts } from './ruts.js';
import { RoverSound } from './sound.js';
import { RoverDisplays } from './displays.js';
import { LandingWash } from '../landing-wash.js';
import { Plumes } from './plume.js';
import { Shade } from './shade.js';

const { clamp, lerp, smoothstep, smootherstep } = THREE.MathUtils;
const V = THREE.Vector3, Q = THREE.Quaternion, M = THREE.Matrix4;
const UP = new V(0, 1, 0), RIGHT = new V(1, 0, 0);
const REACH_DOOR = 1.5;                         // how near a door one has to stand
const STEEP = 33, NEAREST = 7, FURTHEST = 60;   // degrees; metres from the player a pad may be
const DRIVES = 420;                             // metres it comes by itself
const SEEK = 170, LOOKS = 260;                  // metres about the walker a clearing is looked for, and heights read for it in a frame
const room = (r) => (r > .14 ? 7.6 : 4.6) + r;  // from the middle of a pad to a trunk so thick: the hoist comes down between the crowns
const PODS = [[3.35, .24, 3.15], [-3.35, .24, 3.15], [3.35, .24, -3.15], [-3.35, .24, -3.15]];
const BURN = { day: .2, night: 4.6, print: [4, 12] };   // the light of the hoist's engines; no brighter on the picture than `print`, by day and by night, or the snow under them goes white at dusk
const HEAD = { light: 11, print: 26 };          // the head lamps; and no brighter than keeps the ground before them on the picture, however far that is opened up
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _q = new Q(), _q2 = new Q(), _m = new M(), _m2 = new M();

/** Where a script plays: a frame on the ground of a planet that nobody lays anew. */
class Pad {
  constructor(patch) { this.planet = patch.planet; this.origin = patch.origin.clone(); this.turn = patch.turn.clone(); this.back = this.turn.clone().invert(); this.base = patch.base; }
  toLocal(p, out) { return out.copy(p).applyQuaternion(this.turn).add(this.origin); }
  toPatch(local, out) { return out.copy(local).sub(this.origin).applyQuaternion(this.back); }
}

export class MotorPool {
  /**
   * scene; front: the layer drawn over the clouds and their shade; walk: WalkControls; audio; rocks: RockField; flora: the far flora; struck: what became of felled trees;
   * grass: SurfaceInteraction; ship: () => { planet, local, turn, model, view } | null, where it is parked;
   * cut(): the picture has jumped.
   */
  constructor({ scene, front = 0, walk, audio, rocks, flora, struck, grass, tracks, ship, cut }) {
    Object.assign(this, { scene, front, walk, audio, rocks, flora, struck, grass, tracks, parkedShip: ship, cut });
    this.where = 'orbit';                       // orbit | slung | ground
    this.errand = null;                         // null | 'come' | 'clear' (before a lift)
    this.flight = null;                         // what the hoist is doing
    this.picking = false;
    this.site = { good: false, why: '', local: new V(), ahead: new V() };
    this.patch = new GroundPatch({ rocks, trees: flora, struck });
    this.survey = new GroundPatch({ rocks, trees: flora, struck });
    this.scout = new GroundPatch({ rocks, trees: flora, struck });
    this.search = null;                         // for the nearest clearing, while a place is being picked
    this.spare = null;                          // that clearing: { local, ahead }
    this.chassis = new Chassis(this.patch);
    this.pilot = new Pilot();
    this.ride = new Ride(walk);
    this.marker = new Marker(scene);
    this.dust = new WheelDust(scene);
    this.ruts = new Ruts(tracks);
    this.sound = new RoverSound(audio);
    this.goal = new V();
    this.lamps = { want: null, on: 0, head: null, flood: null, burn: [] };
    this.grime = .34; this.wet = 0; this.charge = 91; this.power = 0; this.rolled = 0; this.yoke = 0;
    this.pose = deliveryPose();
    this.stand = { local: new V(), quat: new Q() };
    this.time = 0;
    this.nudge = 0;
    this.link = 1;
    this.ready = false;
  }

  say(key, vars) { this.words = { key, vars, until: this.time + 5.5 }; }

  // ---- the machines themselves ----

  /** Fetched once, long before anybody asks for them. */
  load() {
    if (this.loading) return this.loading;
    const options = { show: view => this.requested && view.onFoot };
    return this.loading = Promise.all([loadKit('argali', options), loadKit('stork', options)]).then(([car, hoist]) => {
      this.displays = new RoverDisplays();
      this.car = new Argali(car, this.displays.texture);
      this.hoist = new Stork(hoist);
      this.car.root.name = 'argali'; this.hoist.root.name = 'stork';
      this.car.root.visible = this.hoist.root.visible = false;
      this.scene.add(this.car.root, this.hoist.root);
      // (a reflector throws its light ahead, and more of it the farther it has to go)
      const lamp = (name, colour, reach, thin) => { const l = new THREE.PointLight(new THREE.Color().setRGB(...colour), 0, reach, thin); l.name = name; l.visible = false; this.scene.add(l); return l; };
      this.lamps.head = lamp('argali-head', [.88, .95, 1], 180, .1);
      this.lamps.flood = lamp('stork-flood', [.90, .96, 1], 60, 1.2);
      // what the engines burn is the light the whole thing is seen by at night: a pair of fires to each side
      // (a flame metres long, not a point: close by its light falls off with the distance and not with its square)
      this.lamps.burn = [-1, 1].map((side) => Object.assign(lamp('stork-burn', [.34, .60, 1], 64, .75), { side }));
      this.wash = new LandingWash(this.scene, this.front, { nozzles: PODS, drop: 0 });
      this.shade = new Shade();
      this.plumes = new Plumes(this.scene, PODS.map(([x, , z]) => [x, .12, z]));
      this.ready = true;
    }).catch((error) => { this.loading = null; console.warn('motor pool:', error); });
  }

  get aboard() { return this.ride.aboard; }
  /** There is dust in the air, or fire. */
  get stirring() { return !!this.wash?.active || !!this.flight; }
  get planet() { return this.where !== 'orbit' ? this.patch.planet : this.flight ? this.flight.pad.planet : null; }
  /** Whether the hoist has nothing to do, and may be lent. */
  get free() { return this.ready && !this.flight && this.errand !== 'clear' && this.where !== 'slung'; }
  /** The ground as it lies under a patch now, for work over it. */
  pad(patch) { return new Pad(patch); }
  /**
   * The hoist does something for somebody else: job = { pad, g, seen, fly(dt, flight, pose), done() }. fly says where it is
   * from frame to frame, in the axes of the pad, with the end of its line (pose.hook) and what hangs there (pose.ends).
   */
  lend(job) {
    if (!this.free) return null;
    const { pad, g, seen = null } = job;
    this.flight = { kind: 'job', t: 0, pad, g, way: this.#way(pad, seen), job };
    this.pose.hook = this.pose.ends = this.pose.belt = null;
    this.#stir(pad);
    return this.flight;
  }
  /** And called off in the middle of that. */
  drops() { const { flight } = this; if (flight?.kind !== 'job') return; this.flight = null; this.pose.hook = this.pose.ends = this.pose.belt = null; this.wash.stop(); flight.then?.(); }
  /** What was lent comes down over another place than it began at. */
  stirs(pad) { if (this.flight?.kind === 'job') this.#stir(pad); }
  /** Metres from a planet-local place to the machine. */
  distanceTo(planet, local) { return this.where === 'ground' && this.patch.planet === planet ? this.stand.local.distanceTo(local) : Infinity; }

  // Keep the landing search away from both ends of a delivery. A machine
  // driving over is still solid where it is now, even with a pad booked.
  clearForShip(planet, local, turn, model) {
    if (this.where === 'orbit' && !this.flight) return true;
    const over = (at) => shipOverCar(model, local, turn, at);
    if (this.where === 'ground' && this.patch.planet === planet && over(this.stand.local)) return false;
    if (this.flight?.pad.planet === planet && over(this.flight.pad.origin)) return false;
    if ((this.flight?.again || this.errand) && this.target.planet === planet && over(this.target.local)) return false;
    if (this.errand === 'clear' && this.patch.planet === planet && over(this.goal)) return false;
    return true;
  }

  // ---- asking for it ----

  /** The key that calls it: shows a place to point it to, and puts that away again. */
  call(state) {
    if (this.aboard || state !== 'walk' || !this.walk.planet) return false;
    if (this.walk.planet.isGasGiant || this.walk.planet.landable === false) return this.#no('rover.no.here');
    if (this.walk.swimming || this.walk.swimBlend > .3) return this.#no('rover.no.swim');
    // still on its way over the net: it is asked for all the same, and the choice opens when it is there
    if (!this.ready) { this.requested = true; this.wanted = true; this.say('rover.wait'); this.load(); return true; }
    if (this.flight && !this.flight.leaving) return this.#no('rover.busy');
    this.picking = !this.picking;
    this.search = this.spare = null;
    if (this.picking) this.cue('ui');
    return true;
  }

  #no(why) { this.say(why); this.audio.cue('denied'); return true; }

  /** The key that agrees. */
  confirm() {
    if (!this.picking) return false;
    const to = this.site.good ? this.site : this.spare;
    if (!to) { this.audio.cue('denied'); return true; }
    this.picking = false; this.words = null;
    this.send(to.local.clone(), to.ahead.clone());
    return true;
  }

  send(local, ahead) {
    const planet = this.walk.planet;
    if (!this.#clearLoad(planet, local, ahead)) { this.#no('rover.why.ship'); return; }
    const far = this.where === 'ground' && this.patch.planet === planet ? this.stand.local.distanceTo(local) : Infinity;
    this.target = { planet, local, ahead };
    const upright = this.chassis.lean < 1.05 && !this.chassis.afloat;
    if (far < DRIVES && upright && !this.refused) {
      this.errand = 'come'; this.goal.copy(local); this.pilot.begin(); this.chassis.disturbed = true;
      this.say('rover.coming', { distance: Math.round(far) });
    } else if (far < 700) { this.fetch(true); this.say('rover.fetch'); }
    else { this.drop(); this.say('rover.inbound'); }
    this.refused = false;
    this.cue('ask');
  }

  /** Aim: the ground the player looks at, and whether six wheels and a hoist can have it. */
  #aim(dt) {
    const { walk, site, survey } = this, planet = walk.planet;
    this.lookAgain = (this.lookAgain ?? 0) - dt;
    if (this.lookAgain > 0) return;
    this.lookAgain = .05;
    const up = _a.copy(walk.posLocal).normalize(), east = _b, north = _c;
    walk.frame(up, east, north);
    const flat = new V().copy(north).multiplyScalar(Math.cos(walk.yaw)).addScaledVector(east, Math.sin(walk.yaw));
    const look = new V().copy(flat).multiplyScalar(Math.cos(walk.pitch)).addScaledVector(up, Math.sin(walk.pitch));
    let d = 0;
    for (let s = 3; s <= FURTHEST; s += 1.5) {
      _d.copy(walk.posLocal).addScaledVector(look, s);
      if (_d.length() < planet.surfaceRadius(_a.copy(_d).normalize())) { d = s; break; }
    }
    d = clamp(d || (walk.pitch > .02 ? 17 : FURTHEST), NEAREST + 1, FURTHEST);
    const at = _d.copy(walk.posLocal).addScaledVector(d < FURTHEST - 1 ? look : flat, d), dir = at.clone().normalize();
    // its driver's door towards the player: right = back at them
    const ahead = new V().crossVectors(flat, dir).normalize();
    site.ahead.copy(ahead);
    site.local.copy(dir).multiplyScalar(planet.surfaceRadius(dir));
    survey.lay(planet, site.local, ahead);
    survey.gather(0, 0, 0, this.parkedShip());
    const why = this.#judge(survey, walk);
    site.good = !why; site.why = why;
    this.marker.lay(survey);
  }

  /**
   * The nearest place it could be set down, looked for a little every frame in
   * rings about the walker: deep in a wood or on a hillside there may be none in
   * sight, and whoever has left it behind must still be able to have it back.
   */
  #seek() {
    const { walk, scout } = this, { planet, posLocal } = walk;
    let { search } = this;
    if (!search || search.planet !== planet || search.from.distanceTo(posLocal) > 15) {
      const up = posLocal.clone().normalize(), east = new V(), north = new V(), { flora } = this;
      walk.frame(up, east, north);
      search = this.search = { planet, from: posLocal.clone(), up, east, north, yaw: walk.yaw, r: NEAREST + 3, i: 0, over: false, trunks: [] };
      this.spare = null;
      if (flora?.field?.nearby && flora.planet === planet && flora.field.cells?.length) {
        const kinds = flora.speciesForField(planet);
        for (const plant of flora.field.nearby(posLocal, SEEK + 9, 1, flora.density)) {
          const r = (kinds[plant.species]?.trunkRadius ?? .3) * plant.width;
          if (r > .075 && !this.struck?.poseOf(plant.id)) search.trunks.push({ at: plant.root, near: room(r) ** 2 });
        }
      }
    }
    for (let looks = 0, tries = 0; !this.spare && !search.over && looks < LOOKS && tries < 200; tries++) {
      const { up, east, north, r } = search, n = Math.ceil(2 * Math.PI * r / (6 + .04 * r)), i = search.i;
      // first the way they look, then to either side of it
      const a = search.yaw + (i & 1 ? 1 : -1) * Math.ceil(i / 2) * 2 * Math.PI / n;
      if (++search.i >= n) { search.i = 0; search.r += 6; search.over = search.r > SEEK; }
      const flat = _a.copy(north).multiplyScalar(Math.cos(a)).addScaledVector(east, Math.sin(a)), over = (x, z, out) => planet.surfaceRadius(out.copy(at).addScaledVector(east, x).addScaledVector(north, z).normalize());
      const at = _b.copy(up).multiplyScalar(search.from.length()).addScaledVector(flat, r), level = planet.surfaceRadius(_c.copy(at).normalize());
      looks++;
      if (planet.hasLiquid && level < planet.seaRadius) continue;
      at.setLength(level);
      if (search.trunks.some((t) => t.at.distanceToSquared(at) < t.near)) continue;
      looks += 5;
      if (planet.hasLiquid && planet.sampleWaterSurface?.(at, planet.weatherHours, { normal: false })?.surfaceRadius > level + .35) continue;
      if (Math.hypot(over(2.2, 0, _d) - over(-2.2, 0, _d), over(0, 2.2, _d) - over(0, -2.2, _d)) / 4.4 > Math.tan((STEEP + 2) * Math.PI / 180)) continue;
      looks += 40;
      const local = at.clone(), ahead = new V().crossVectors(flat, local).normalize();
      scout.lay(planet, local, ahead);
      scout.gather(0, 0, 0, this.parkedShip());
      if (!this.#judge(scout, walk)) this.spare = { local, ahead };
    }
  }

  /** Where it is, or where it will be set down: what somebody looking for it wants shown. */
  spot(planet) {
    if (this.picking && !this.site.good && this.spare && this.walk.planet === planet) return this.spare.local;
    if (this.flight && (this.flight.again || this.where === 'slung' && this.flight.kind === 'down')) return this.target.planet === planet ? this.target.local : null;
    return this.where === 'ground' && this.patch.planet === planet ? this.stand.local : null;
  }

  // The chosen place can go stale between aiming, agreeing and returning
  // with the load. Check the entire descent before moving the real patch.
  #clearLoad(planet, local, ahead) {
    const ship = this.parkedShip();
    if (ship?.planet !== planet || !shipOverCar(ship.model, ship.local, ship.turn, local)) return true;
    const { scout } = this, up = local.clone().normalize(), across = new V().crossVectors(ahead, up).normalize();
    const at = new V();
    for (let r = 6; r <= 36; r += 6) for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      at.copy(local).addScaledVector(across, r * Math.cos(a)).addScaledVector(ahead, r * Math.sin(a));
      if (shipOverCar(ship.model, ship.local, ship.turn, at)) continue;
      scout.lay(planet, at, ahead);
      scout.gather(0, 0, 0, ship);
      if (this.#judge(scout, this.walk)) continue;
      local.copy(scout.origin);
      return true;
    }
    return false;
  }

  #judge(patch, walk) {
    if (patch.shipContact.occupied(0, -.5, 0, 4.6, 13)) return 'ship';
    // a plane through what it would stand on, and what stands out of that plane
    let n = 0, sy = 0, sxy = 0, szy = 0, sxx = 0, szz = 0, deep = 0;
    const hs = [];
    for (let i = -2; i <= 2; i++) for (let j = -3; j <= 3; j++) {
      const x = i * 1.0, z = j * 1.15, y = patch.height(x, z);
      hs.push([x, z, y]); n++; sy += y; sxy += x * y; szy += z * y; sxx += x * x; szz += z * z;
      deep = Math.max(deep, patch.water(x, z) - y);
    }
    const mean = sy / n, gx = sxy / sxx, gz = szy / szz;
    if (deep > .35) return 'water';
    // what its brakes hold it on, with some to spare: less on ice and loose sand than on turf
    const slope = Math.atan(Math.hypot(gx, gz)) * 180 / Math.PI;
    if (slope > Math.min(STEEP, Math.atan(.86 * patch.grip()) * 180 / Math.PI)) return 'steep';
    if (hs.some(([x, z, y]) => Math.abs(y - mean - gx * x - gz * z) > .85)) return 'rough';
    const me = patch.toPatch(walk.posLocal, _a);
    if (Math.hypot(me.x, me.z) < NEAREST) return 'close';
    for (const t of patch.trunks) if (Math.hypot(t.x, t.z) < room(t.r)) return 'trees';
    if (this.rocks?.planet === patch.planet && !this.rocks.clearPad(patch.planet, patch.origin)) return 'rough';
    return '';
  }

  /** Stands it on the ground by the walker at once (captures and tests). */
  put(forward, right, turn) {
    const { walk, patch, chassis } = this, up = _a.copy(walk.posLocal).normalize(), east = new V(), north = new V();
    walk.frame(up, east, north);
    const ahead = north.clone().multiplyScalar(Math.cos(walk.yaw)).addScaledVector(east, Math.sin(walk.yaw)), side = new V().crossVectors(ahead, up);
    const at = walk.posLocal.clone().addScaledVector(ahead, forward).addScaledVector(side, right);
    if (!this.#clearLoad(walk.planet, at, ahead)) return false;
    this.flight = null; this.errand = null; this.wash.stop();
    patch.lay(walk.planet, at, ahead.applyAxisAngle(up, -turn));
    patch.gather(0, 0, 0, this.parkedShip());
    chassis.gravity = walk.planet.gravity || 9.8; chassis.up.set(0, 1, 0);
    chassis.settle(0, 0, 0);
    for (let i = 0; i < 120; i++) chassis.update(1 / 60);
    chassis.takeHit();
    this.where = 'ground'; this.ruts.end(); this.#stood();
    return true;
  }

  // ---- the hoist's work ----

  /** The quarter it can come from without a hill in its way: from beyond the pad first, as the player sees it. */
  #way(pad, seen) {
    const planet = pad.planet, base = seen ? Math.atan2(-seen.x, -seen.z) : 0;
    const clear = (way) => {
      for (const t of [2.5, 3.8, 5, 6, 7]) {
        pad.toLocal(inbound(t, way, _a), _b);
        if (_b.length() - planet.surfaceRadius(_c.copy(_b).normalize()) < 14) return false;
      }
      return true;
    };
    const quarter = (a) => ({ x: Math.sin(a), z: Math.cos(a) });
    for (const high of [1, 1.6, 2.6]) for (const turn of [.35, -.35, 0, .8, -.8, 1.3, -1.3, 2, -2, 3]) {
      const way = { from: quarter(base + turn), off: quarter(base + turn * .3 + (turn < 0 ? -.8 : .8)), high };
      if (clear(way)) return way;
    }
    return { from: quarter(base), off: quarter(base), high: 3.5 };
  }

  drop() {
    if (this.#later(() => this.drop())) return;
    const { target, patch, chassis } = this;
    if (!this.#clearLoad(target.planet, target.local, target.ahead)) {
      if (this.flight) this.flight.again = false;
      this.say('rover.stuck');
      return;
    }
    patch.lay(target.planet, target.local, target.ahead);
    chassis.gravity = target.planet.gravity || 9.8;
    chassis.up.set(0, 1, 0);
    patch.gather(0, 0, 0, this.parkedShip());
    // how it will sit there once the springs have taken it
    const rest = new Chassis(patch);
    rest.gravity = chassis.gravity; rest.settle(0, 0, 0);
    for (let i = 0; i < 90; i++) rest.update(1 / 60);
    const pad = new Pad(patch), seen = patch.toPatch(this.walk.posLocal, new V());
    this.flight = { kind: 'down', t: 0, pad, g: chassis.gravity, way: this.#way(pad, seen), rest: { position: rest.position.clone(), quaternion: rest.quaternion.clone() } };
    this.where = 'slung'; this.ruts.end();
    this.errand = null; this.refused = false;
    this.chassis.place(rest.position, rest.quaternion);
    this.#stir(pad);
  }

  // What it does for others it does to the end first
  #later(then) { if (this.flight?.kind !== 'job') return false; this.flight.then = then; return true; }

  /** Comes for it where it stands; again: and sets it down at the target after that. */
  fetch(again) {
    if (this.#later(() => this.fetch(again))) return;
    const { patch, chassis } = this;
    // With the ship staying put, first roll out from under any overhang.
    // On departure the ship is already gone by the time the lines tighten.
    if (again) {
      const ship = this.parkedShip(), at = this.stand.local;
      if (ship?.planet === patch.planet && shipOverCar(ship.model, ship.local, ship.turn, at)) {
        const ahead = new V(0, 0, -1).applyQuaternion(this.stand.quat);
        if (this.errand === 'clear' || !this.#clearLoad(patch.planet, this.goal.copy(at), ahead)) {
          this.errand = null; chassis.input.hand = true; this.say('rover.stuck'); return;
        }
        this.errand = 'clear'; this.pilot.begin(); chassis.disturbed = true;
        if (_a.copy(this.goal).sub(at).dot(ahead) < -1) this.pilot.back = 2;
        return;
      }
    }
    // the hoist lines itself up with the machine: the ground is laid out along it
    _a.set(0, 0, -1).applyQuaternion(chassis.quaternion);
    if (Math.hypot(_a.x, _a.z) < .2) _a.set(0, 1, 0).applyQuaternion(chassis.quaternion);
    _a.applyQuaternion(patch.turn);
    this.#relay(_a.clone());
    const pad = new Pad(patch), seen = patch.toPatch(this.walk.posLocal, new V());
    this.errand = null;
    this.flight = { kind: 'up', t: 0, pad, g: chassis.gravity, way: this.#way(pad, seen), rest: { position: chassis.position.clone(), quaternion: chassis.quaternion.clone() }, again };
    this.#stir(pad);
  }

  #stir(pad) {
    this.stirred = pad.origin;
    this.wash.stop();
    this.wash.begin(pad.planet, pad.origin, _a.set(0, 0, -1).applyQuaternion(pad.turn));
    // four rocket motors ten metres up get down to the soil between dry tufts, as the ship's cold lift does not
    if (this.wash.kind === 'grass' && (pad.kind ?? this.patch.kind) !== 'wet') this.wash.flow.reset('soil');
    this.wash.flow.push = 0;
  }

  /** The ship is leaving: what is down here goes home by itself. */
  farewell() {
    this.picking = false;
    if (this.where === 'ground' && !this.aboard && !(this.flight?.kind === 'up')) this.fetch(false);
    else if (this.flight) this.flight.again = false;
  }

  /** Out of the world at once. */
  stow() {
    this.where = 'orbit'; this.flight = null; this.errand = null; this.picking = false; this.ride.stage = null;
    if (!this.ready) return;
    this.car.root.visible = this.hoist.root.visible = false;
    this.#dark();
    this.wash.stop();
  }
  #dark() { const { head, flood, burn } = this.lamps; for (const l of [head, flood, ...burn]) l.visible = false; }

  #fly(dt) {
    const { flight, chassis, patch, pose } = this;
    if (!flight) return;
    const { kind, pad } = flight, before = flight.t;
    if (kind === 'job') {
      flight.job.fly(dt, flight, pose);
      if (pose.over) { this.flight = null; pose.hook = pose.ends = pose.belt = null; flight.job.done?.(); flight.then?.(); }
      return;
    }
    // nobody has four tonnes let down on them
    const under = this.walk.active && this.walk.planet === pad.planet && !this.aboard ? _a.copy(this.walk.posLocal).sub(pad.origin).applyQuaternion(_q.copy(pad.turn).invert()) : null;
    const waits = kind === 'down' && flight.t > FALL + .2 && flight.t < FALL + 1.2 && under && Math.abs(under.x) < 2.9 && Math.abs(under.z) < 4.4;
    if (waits) { flight.sway = (flight.sway ?? 0) + dt; if (!flight.told) { flight.told = true; this.say('rover.clear'); } } else flight.t += dt;
    const opts = { g: flight.g, way: flight.way, rest: flight.rest };
    (kind === 'down' ? setDown : pickUp)(flight.t, opts, pose);
    if (flight.sway) pose.hoist.position.y += .05 * Math.sin(flight.sway * 1.6);
    const past = (t) => before < t && flight.t >= t;
    if (kind === 'down') {
      if (this.where === 'slung') {
        // the last of the way it turns to the lie of the land
        const k = smootherstep(flight.t, HANDOVER - 1.5, HANDOVER);
        pose.rover.position.lerp(flight.rest.position, smoothstep(flight.t, HANDOVER - .9, HANDOVER)); pose.rover.quaternion.slerp(flight.rest.quaternion, k);
        chassis.position.copy(pose.rover.position); chassis.quaternion.copy(pose.rover.quaternion);
        this.#dangle(dt);
        if (past(HANDOVER)) { this.where = 'ground'; const q = chassis.wheels.map((w) => w.q); chassis.place(pose.rover.position, pose.rover.quaternion); chassis.wheels.forEach((w, i) => { w.q = q[i]; }); chassis.velocity.y = -.25; this.sound.once('rover_thump', .5, .9); }
      }
      if (past(HANDOVER + .55)) { this.sound.once('rover_hook', .8); this.say('rover.down'); }
    } else {
      if (past(LIFTED - .7)) this.sound.once('rover_hook', .8);
      if (flight.t >= LIFTED) {
        if (this.where === 'ground') { this.where = 'slung'; this.ruts.end(); this.sound.once('rover_creak', .6); }
        chassis.position.copy(pose.rover.position); chassis.quaternion.copy(pose.rover.quaternion); chassis.velocity.set(0, 0, 0);
        this.#dangle(dt);
      }
      // it goes round out of sight and is back
      if (flight.again && flight.t > LIFTED + 3.2 + 6.5) { this.drop(); return; }
    }
    if (pose.over) { this.flight = null; if (this.where === 'slung') this.stow(); }
  }

  /** Off the ground the wheels hang; near it they are the first to feel it. */
  #dangle(dt) {
    const { chassis, patch } = this;
    for (const w of chassis.wheels) {
      _a.set(w.x, 0, w.z).applyQuaternion(chassis.quaternion).add(chassis.position);
      const want = Math.abs(_a.x) + Math.abs(_a.z) < 20 && _a.y < 3 ? clamp(patch.height(_a.x, _a.z) - _a.y, DROOP, BUMP) : DROOP;
      w.q += (want - w.q) * Math.min(1, dt * 18); w.angle *= 1 - Math.min(1, dt * 3); w.contact = false; w.omega *= 1 - Math.min(1, dt * .6); w.turn += w.omega * dt; w.slip = 0; w.load = 0;
    }
  }

  // ---- on the ground ----

  /** Lays the patch afresh under the machine; everything said in it is said again in the new one. */
  #relay(ahead = null) {
    const { patch, chassis } = this, was = new Pad(patch), at = patch.toLocal(chassis.position, new V());
    patch.lay(patch.planet, at, ahead);
    const turn = _q.copy(patch.back).multiply(was.turn).clone(), move = (p) => patch.toPatch(was.toLocal(p, _b), p);
    move(chassis.position);
    chassis.quaternion.premultiply(turn).normalize();
    for (const v of [chassis.velocity, chassis.spin]) v.applyQuaternion(turn);
    for (const w of chassis.wheels) { move(w.point); w.normal.applyQuaternion(turn); }
    this.dust.relay({ place: move, way: (v) => v.applyQuaternion(turn) });
    this.displays?.rebase((x, z) => { const p = move(new V(x, 0, z)); return [p.x, p.z]; });
  }

  #drive(dt) {
    const { patch, chassis } = this;
    if (this.where !== 'ground' || !(dt > 0)) return;
    if (Math.hypot(chassis.position.x, chassis.position.z) > RELAY && this.flight?.kind !== 'up') this.#relay();
    const p = chassis.position, ship = this.parkedShip();
    if (chassis.asleep && !this.aboard && !this.errand) {
      // the ground it was parked on is drawn finer as somebody comes near: it finds its feet again
      patch.shipContact.bind(patch, ship, this.stand.local);
      if (patch.follow(p.x, p.z, true) < .025 && !patch.shipContact.intersects(p, chassis.quaternion, chassis.wheels)) {
        this.#stood(); return;
      }
      chassis.disturbed = true;
    }
    patch.gather(p.x, p.y, p.z, ship, dt);
    // (pushed up by its wheels instead it would leave the ground by metres where little pulls it down)
    p.y += patch.heaved;
    if (this.errand) {
      if (this.target.planet !== patch.planet) this.errand = null;
      else {
        patch.toPatch(this.goal, _a);
        const clearing = this.errand === 'clear';
        if (clearing && (ship?.planet !== patch.planet || !shipOverCar(ship.model, ship.local, ship.turn, this.stand.local))) {
          // It only needs clear sky, not a precise parking manoeuvre.
          this.pilot.done = true;
          Object.assign(chassis.input, { throttle: 0, steer: 0, brake: 1, hand: true });
        } else this.pilot.steer(dt, chassis, patch, _a.x, _a.z, clearing ? 0 : 2.6);
        // it does not run its own people over
        if (this.walk.active && this.walk.planet === patch.planet) {
          patch.toPatch(this.walk.posLocal, _b).sub(p); _c.set(0, 0, -Math.sign(chassis.speed || 1)).applyQuaternion(chassis.quaternion);
          const on = _b.dot(_c), off = _b.addScaledVector(_c, -on).setY(0).length();
          if (on > 0 && on < 6 + Math.abs(chassis.speed) && off < 2.4) { chassis.input.throttle = 0; chassis.input.brake = 1; }
        }
        if (this.pilot.lost) { chassis.input.hand = true; this.refused = true; this.say('rover.stuck'); this.fetch(true); }
        else if (clearing && this.pilot.done && Math.abs(chassis.speed) < .4) this.fetch(true);
        else if (this.pilot.done && Math.abs(chassis.speed) < .4) { this.errand = null; chassis.input.hand = true; chassis.input.brake = 0; this.say('rover.here'); }
      }
    } else if (!this.aboard) Object.assign(chassis.input, { throttle: 0, steer: 0, brake: 0, hand: true, boost: false });
    patch.toLocal(p, _a).normalize().applyQuaternion(patch.back);
    chassis.up.copy(_a);
    chassis.update(dt);
    const far = Math.abs(chassis.speed) * dt;
    this.rolled += far;
    this.#stood();
    this.#touch(dt);
  }

  /** The car as the trees of `planet` meet it, or null. */
  among(planet) { return this.ready && this.where === 'ground' && this.patch.planet === planet ? this.stand : null; }
  /** Whether what is heard is heard from inside the cab. */
  get shut() { return this.aboard && this.ride.stage === 'drive' && this.ride.view === 'cab'; }

  /** Where it is, in the planet's own axes. */
  #stood() {
    const { patch, chassis, stand } = this;
    // Do not extrapolate past the last tested pose beside a ship.
    const extra = chassis.asleep || patch.shipContact.active ? 0 : chassis.spare;
    patch.toLocal(_a.copy(chassis.position).addScaledVector(chassis.velocity, extra), stand.local);
    stand.quat.copy(patch.turn).multiply(chassis.quaternion);
  }

  /** What it does to the grass, the sand and the water it goes through. */
  #touch(dt) {
    const { chassis, patch } = this, v = Math.abs(chassis.speed);
    const impact = patch.shipContact.impact;
    if (this.aboard && patch.shipContact.active && impact > 1.4) rumble(Math.min(.9, impact * .06), 140, .3);
    this.tread = (this.tread ?? 0) - dt;
    if (this.tread <= 0 && (v > .25 || chassis.afloat)) {
      this.tread = .09;
      patch.toLocal(_a.set(0, 0, -Math.sign(chassis.speed || 1) * 1.6).applyQuaternion(chassis.quaternion).add(chassis.position), _b);
      _b.normalize().multiplyScalar(patch.planet.surfaceRadius(_c.copy(_b).normalize()));
      this.grass?.inject(_b, 2.6, 1, 1.0);
    }
    this.ruts.update(dt, chassis, patch);
    // what stood in the way: down, or shaken
    if (this.struck?.knock) { chassis.hit = Math.max(chassis.hit, this.struck.knock); this.struck.knock = 0; }
    for (const t of patch.trunks) {
      if (!t.plant || !this.struck) { t.struck = 0; continue; }
      if (t.given && !t.told) {
        t.told = true;
        this.struck.fell(t.plant, _a.copy(t.way).applyQuaternion(patch.turn), t.speed);
        if (this.aboard && t.r > .05) rumble(clamp(.15 + t.r * 3, 0, .8), 90 + 400 * t.r, clamp(.2 + t.r * 2, 0, .7));
      } else if (t.struck > 1.4 && !(this.time < t.quiet)) {
        t.quiet = this.time + .5;
        this.struck.shake(t.plant, _a.copy(t.way).applyQuaternion(patch.turn), t.struck);
        if (this.aboard) rumble(clamp(.2 + t.struck / 12, 0, 1), 180, clamp(t.struck / 12, 0, .9));
      }
      t.struck = 0;
    }
  }

  // ---- somebody aboard ----

  /** Which door they stand at: 1 right, -1 left, 0 none. */
  door() {
    if (this.where !== 'ground' || this.aboard || !this.walk.active || this.walk.planet !== this.patch.planet || this.flight?.kind === 'up') return 0;
    const at = _a.copy(this.walk.posLocal).sub(this.stand.local).applyQuaternion(_q.copy(this.stand.quat).invert());
    if (at.y < -.4 || at.y > 4 || Math.abs(this.chassis.speed) > .8 || this.chassis.lean > 1.05) return 0;
    const side = Math.sign(at.x) || 1;
    return Math.abs(Math.abs(at.x) - 2.2) < REACH_DOOR && Math.abs(at.z + .5) < 1.9 && this.#doorStep(side, -.62) < Infinity ? side : 0;
  }

  /** The key for doors. True if it was for us. */
  use() {
    if (this.confirm()) return true;
    if (this.ride.stage === 'drive') {
      if (Math.abs(this.chassis.speed) > 2.5) { this.say('rover.tooFast'); return true; }
      const exit = this.#wayOut();
      if (!exit) { this.audio.cue('denied'); return true; }
      this.ride.leave(exit.side, exit.z, exit.to);
      this.sound.once('rover_door', .8);
      return true;
    }
    if (this.aboard) return true;
    const side = this.door();
    if (!side) return false;
    this.errand = null; this.picking = false;
    this.ride.board(side, this.#hull());
    this.chassis.disturbed = true;
    this.sound.once('rover_door', .8);
    return true;
  }

  #doorStep(side, z) {
    const { patch, chassis } = this;
    _a.set(side * 2.35, 0, z).applyQuaternion(chassis.quaternion).add(chassis.position);
    const { x, y, z: along } = _a, h = patch.height(x, along), water = patch.water(x, along);
    if (patch.shipContact.occupied(x, Math.max(h, water), along, .52, 2.2)) return Infinity;
    const near = patch.trunks.some((t) => Math.hypot(t.x - x, t.z - along) < t.r + .45);
    return Math.abs(h - y) + (near ? 9 : 0) + Math.max(0, water - h - .8);
  }

  // Lying on its side or its roof: the nearest level spot round about that nothing stands on
  #crawlOut() {
    const { patch, chassis } = this, { x, z } = chassis.position, here = patch.height(x, z);
    _a.set(1, 0, 0).applyQuaternion(chassis.quaternion);
    const first = Math.atan2(_a.z, _a.x); let best = null;
    for (const far of [3.1, 4.2]) for (let k = 0; k < 12; k++) {
      const a = first + k * Math.PI / 6, px = x + Math.cos(a) * far, pz = z + Math.sin(a) * far, h = patch.height(px, pz), water = patch.water(px, pz);
      if (patch.shipContact.occupied(px, Math.max(h, water), pz, .52, 2.2) || water - h > 1.1) continue;
      if (patch.trunks.some((t) => Math.hypot(t.x - px, t.z - pz) < t.r + .45)) continue;
      const cost = Math.abs(h - here) + far * .4 + Math.max(0, water - h);
      if (!best || cost < best.cost) best = { cost, px, h, pz };
    }
    return best && { side: 1, z: 0, to: patch.toLocal(_a.set(best.px, best.h, best.pz), new THREE.Vector3()) };
  }

  #wayOut() {
    if (this.chassis.lean > 1.05) return this.#crawlOut();
    for (const z of [-.62, .7, -2.1, 2.6, -3.4, 3.6]) {
      const right = this.#doorStep(1, z), left = this.#doorStep(-1, z);
      if (Math.min(right, left) < Infinity) return { side: right <= left + .5 ? 1 : -1, z };
    }
    return null;
  }

  /** What the driver's own body has to know, or null when nobody sits in it. */
  driver() {
    if (!this.aboard || !this.ready) return null;
    const { ride } = this;
    this.seat ??= seatedIn(this.car);
    const seat = this.seat(), { place, seatPose: { grips } } = seat; grips.forEach((g, i) => { g.hold = ride.hold(i > 0); });
    // getting in and out one's body goes with one's eyes
    _a.copy(EYE); if (ride.stage !== 'drive' && ride.seated) _a.copy(this.walk.posLocal).sub(this.stand.local).applyQuaternion(_q.copy(this.stand.quat).invert());
    seat.home ??= [...place]; place.forEach((_, i) => { place[i] = seat.home[i] + _a.getComponent(i) - EYE.getComponent(i); });
    return Object.assign(seat, { seated: ride.seated, outside: ride.view === 'chase', lookYaw: ride.view === 'cab' ? -ride.off : 0, pitch: ride.view === 'cab' ? this.walk.pitch : 0 });
  }

  view() { if (this.ride.stage !== 'drive') return false; this.ride.asked = this.ride.toggle(); this.cut?.(); return true; }
  lights() { if (!this.aboard) return false; this.lamps.want = !(this.lamps.want ?? this.lamps.auto); this.sound.once('rover_hook', .25, 1.7); return true; }

  #hull() {
    const { patch, stand, chassis } = this;
    this.hull ??= { height: (local) => { const p = patch.toPatch(local, _hp); return p.y - Math.max(patch.height(p.x, p.z), patch.water(p.x, p.z)); } };
    return Object.assign(this.hull, { planet: patch.planet, local: stand.local, quat: stand.quat, speed: chassis.speed });
  }

  /** While somebody is aboard this moves them instead of their legs. True: it did. */
  carry(dt, keys) {
    if (!this.aboard) return false;
    this.ride.command(keys, this.chassis.input);
    this.#drive(dt);
    this.stepped = true;
    if (this.ride.update(dt, this.#hull()) === 'left') { this.sound.once('rover_shut', .7); this.chassis.input.hand = true; }
    if (this.walk.quat) this.stage = this.ride.stage;
    return true;
  }

  /** A walker goes round it. */
  keepOut(walk) {
    if (this.where === 'orbit' || this.aboard || walk.planet !== this.patch.planet) return;
    if (walk.posLocal.distanceToSquared(this.stand.local) > 60) return;
    const inv = _q.copy(this.stand.quat).invert(), at = _a.copy(walk.posLocal).sub(this.stand.local).applyQuaternion(inv);
    const feet = at.y - walk.eyeHeight;
    if (feet > 2.4 || at.y < .3) return;
    const pad = .34;
    // hull, and the wheels that stand out of it
    for (const [hx, z0, z1] of [[1.12, -3.2, 3.25], [1.72, -2.95, -1.55], [1.72, .15, 2.95], [1.36, -1.55, .15]]) {
      const x = hx + pad, a = z0 - pad, b = z1 + pad;
      if (Math.abs(at.x) >= x || at.z <= a || at.z >= b) continue;
      const out = [x - Math.abs(at.x), at.z - a, b - at.z], least = Math.min(...out);
      if (least === out[0]) at.x = Math.sign(at.x || 1) * x; else if (least === out[1]) at.z = a; else at.z = b;
    }
    const up = _c.copy(walk.posLocal).normalize(), moved = _b.copy(at).applyQuaternion(this.stand.quat).add(this.stand.local).sub(walk.posLocal);
    walk.posLocal.add(moved.addScaledVector(up, -moved.dot(up)));
  }

  // ---- every frame ----

  /**
   * In the ship's own hall, before anybody has flown anywhere: the hoist stands on its legs
   * with the machine under it, where a walker passes them on the way to the ramp.
   * hall: { group, gate: { position, quaternion }, sill, x, z, yaw }.
   */
  #exhibit(dt, ctx) {
    const { hall, night } = ctx, { car, hoist } = this;
    if (this.shown !== hall.group) {
      this.shown = hall.group;
      hall.group.add(car.root, hoist.root);
      _b.set(hall.x, hall.sill, hall.z);
      _q.setFromAxisAngle(UP, hall.yaw).premultiply(hall.gate.quaternion);
      car.root.position.copy(_b).applyQuaternion(hall.gate.quaternion).add(hall.gate.position); car.root.quaternion.copy(_q);
      this.shade.lay(hall.group, _a.set(0, .012, 0).applyQuaternion(_q).add(car.root.position), _q);
      hoist.root.position.copy(DOCK).applyQuaternion(_q).add(car.root.position); hoist.root.quaternion.copy(_q);
      const flat = { height: () => 0, water: () => -99, trunks: [], hold: 1, grip: () => 1, kind: 'rock' }, rest = new Chassis(flat);
      rest.settle(0, 0, 0); for (let i = 0; i < 90; i++) rest.update(1 / 60);
      car.root.position.add(_a.copy(rest.position).applyQuaternion(_q));
      car.follow(rest); car.pose({ yoke: 0, charge: this.charge, power: 0 });
      car.setDoor(1, 0); car.setDoor(-1, 0);
      hoist.setLegs(1);
      for (const root of [car.root, hoist.root]) { root.visible = true; root.updateMatrixWorld(true); }
      hoist.reel(_m.copy(hoist.root.matrixWorld).invert().multiply(car.root.matrixWorld), 0);
      this.#dark();
      for (const m of [car, hoist]) {
        const u = m.uniforms;
        u.uDust.value.set(.33, .30, .26, .10); u.uWet.value = 0;
        u.uLampLow.value.set(0, 0, 0, .4); u.uLampHigh.value.set(3, 0, .5, 0);
        for (const k of ['uGlowA', 'uGlowB', 'uGlowC', 'uGlowD']) u[k].value.set(0, 0, 0);
      }
      car.uniforms.uScreenGain.value = .1;
    }
    const far = car.root.getWorldPosition(_a).length() / Math.max(.25, ctx.zoom ?? 1);
    car.setDetail(far); hoist.setDetail(far);
    for (const m of [car, hoist]) { m.uniforms.uUp.value.set(0, 1, 0).applyQuaternion(m.root.getWorldQuaternion(_q)); m.setEnvironment(ctx.environment, ctx.intensity); }
  }

  #leaveHall() {
    this.shown = null; this.shade.lift();
    this.scene.add(this.car.root, this.hoist.root);
    this.car.root.visible = this.hoist.root.visible = false;
    this.hoist.setLegs(0);
  }

  /** ctx: { state, paused, nav, light, night: 0..1, air: 0..1, rain: 0..1, environment, intensity, clock, distanceShip, camera } */
  update(dt, ctx) {
    const live = ctx.paused ? 0 : dt, { nav } = ctx;
    this.time += live;
    if (!this.ready) return;
    if (this.wanted) { this.wanted = false; this.words = null; if (ctx.state === 'walk' && !this.aboard && !this.flight && !this.walk.swimming) { this.picking = true; this.search = this.spare = null; this.cue('ui'); } }
    if (ctx.hall && this.where === 'orbit' && !this.flight) { this.#exhibit(live, ctx); return; }
    if (this.shown) this.#leaveHall();
    if (this.picking && (ctx.state !== 'walk' || this.aboard)) this.picking = false;
    if (this.picking && live) { this.#aim(live); if (!this.site.good) this.#seek(); }
    this.#fly(live);
    if (!this.stepped) this.#drive(live); else this.stepped = false;
    if (this.where === 'slung') this.#stood();
    const marking = this.picking || (this.flight?.kind === 'down' && this.where === 'slung') || this.errand === 'come';
    if (this.marker.mesh || marking) {
      this.marker.gain = lerp(2.4, .55, ctx.night);
      this.marker.update(live, marking, this.picking ? this.site.good : true);
      if (this.marker.mesh) this.#place(this.marker.mesh, this.survey, _a.set(0, 0, 0), _q.identity(), nav);
    }
    this.#dress(live, ctx);
    this.#hear(live, ctx);
  }

  #place(object, frame, position, quaternion, nav) {
    if (!frame.planet) return;
    frame.planet.localPositionToWorld(frame.toLocal(position, _d), object.position).sub(nav.pos);
    object.quaternion.copy(frame.planet.frameOrientation).multiply(frame.turn).multiply(quaternion);
    object.updateMatrixWorld(true);
  }

  #dress(dt, ctx) {
    const { car, hoist, chassis, patch, flight, pose, lamps, ride } = this, { nav, night, light } = ctx;
    car.root.visible = this.where !== 'orbit';
    hoist.root.visible = !!flight;
    if (!car.root.visible && !flight) { this.#dark(); this.plumes?.update(dt, null, 0, 0, 0); this.shade?.drape(null, null); this.dust.update(dt, null, patch, light, 9); this.wash?.active && this.#blow(dt, ctx, null); return; }
    const planet = flight ? flight.pad.planet : patch.planet;
    if (car.root.visible) {
      planet.localPositionToWorld(this.stand.local, car.root.position).sub(nav.pos);
      car.root.quaternion.copy(planet.frameOrientation).multiply(this.stand.quat);
      const far = car.root.position.length(), inside = this.aboard && ride.view === 'cab' || ride.stage === 'in' && ride.t > 1 || ride.stage === 'out' && ride.view === 'cab' && ride.t < 1;
      car.setDetail(far / Math.max(.25, ctx.zoom ?? 1), inside);
      car.follow(chassis);
      this.yoke += (chassis.steer - this.yoke) * Math.min(1, dt * 14);
      const awake = this.where === 'ground' && (this.aboard || this.errand);
      const pull = awake ? chassis.input.throttle * Math.min(1, .3 + Math.abs(chassis.speed) * .08) * (chassis.input.boost ? 265 : 165) - chassis.input.brake * Math.min(80, Math.abs(chassis.speed) * 9) : 0;
      this.power += (pull - this.power) * Math.min(1, dt * 4);
      this.charge = clamp(this.charge - this.power * dt * .00022 + (night < .6 && !awake ? dt * .02 : 0), 8, 100);
      car.pose({ yoke: this.yoke, charge: this.charge, power: this.power });
      const open = ride.door;
      for (const side of [-1, 1]) car.setDoor(side, side === ride.side ? open : 0);
      // dust of the country it goes through, and what washes it off
      const loose = { snow: 0, dust: .9, wet: .35, dry: .62, rock: .2 }[patch.kind] ?? .5;
      if (this.where === 'ground') this.grime = clamp(this.grime + Math.abs(chassis.speed) * dt * .0011 * loose - dt * (.06 * ctx.rain + .35 * smoothstep(chassis.wading, .15, .8)), .16, .92);
      this.wet = Math.max(this.wet - dt * .03, ctx.rain, smoothstep(chassis.wading, .1, .5) * .8);
      const u = car.uniforms, c = this.dust.colour;
      u.uDust.value.set(c.r, c.g, c.b, this.grime); u.uWet.value = this.wet;
      u.uUp.value.copy(car.root.position).add(nav.pos).sub(planet.posUniv).normalize();
      // lamps
      lamps.auto = night > .45;
      const on = awake ? Number(lamps.want ?? lamps.auto) : 0;             // (what hangs under the hoist is cargo, and dark)
      lamps.on += (on - lamps.on) * Math.min(1, dt * 9);
      const beat = this.errand || this.where === 'slung' ? (Math.sin(this.time * 7) > .2 ? 1 : 0) : 0, stop = awake && (chassis.input.brake > .1 || chassis.input.hand) ? 1 : 0;
      const back = awake && (chassis.speed < -.3 || chassis.input.throttle < 0) ? 1 : 0;
      const seat = this.aboard ? 1 : 0, dim = lerp(1, .16, night);
      this.lit = (this.lit ?? 0) + ((seat || open > .02 ? 1 : 0) - (this.lit ?? 0)) * Math.min(1, dt * 3);
      u.uLampLow.value.set(0, lamps.on * lerp(60, 26, night), lamps.on * lerp(24, 10, night), (.4 + 3.2 * lamps.on + 14 * stop) * lerp(1, .17, night));
      u.uLampHigh.value.set(.5 + beat * lerp(26, 9, night), this.lit * lerp(1.6, .55, night), .2 + this.lit * dim * .6, back * lerp(30, 7, night));
      u.uGlowA.value.set(1, .9, .74).multiplyScalar(this.lit * lerp(.7, .20, night) * (inside ? 1 : 1.5));
      u.uGlowB.value.set(.6, .85, 1).multiplyScalar(this.lit * lerp(.28, .11, night));
      u.uGlowC.value.set(1, .97, .92).multiplyScalar(lamps.on * lerp(6, 1.4, night)); u.uGlowD.value.set(1, .10, .05).multiplyScalar((lamps.on * 1.2 + stop * 2.5) * lerp(1, .35, night));
      u.uScreenGain.value = lerp(.62, .17, night) * (.35 + .65 * this.lit);
      car.setEnvironment(ctx.environment, ctx.intensity);
      this.#beam(lamps.head, car.root, _a.set(0, 1.18, -3.32), _b.set(0, -.022, -1), .60, lamps.on * Math.min(HEAD.light, HEAD.print / Math.max(ctx.exposure ?? 1.2, 1e-3)), far < 160);
      if (this.lit > .01 && far < 12) this.#screens(dt, ctx);
    } else lamps.head.visible = false;
    if (flight) {
      this.#place(hoist.root, flight.pad, pose.hoist.position, pose.hoist.quaternion, nav);
      hoist.setDetail(hoist.root.position.length() / Math.max(.25, ctx.zoom ?? 1));
      hoist.setLegs(0);
      _m.copy(hoist.root.matrixWorld).invert();
      const job = flight.kind === 'job';
      hoist.sling(job && pose.hook ? this.#within(pose.hook, _hook) : null, job && pose.ends ? pose.ends.map((p, i) => this.#within(p, _ends[i])) : null, job && pose.belt ? this.#within(pose.belt, _belt) : null);
      hoist.reel(!job && pose.held && this.where === (flight.kind === 'down' ? 'slung' : this.where) ? _m2.multiplyMatrices(_m, car.root.matrixWorld) : null, job ? 0 : pose.slack);
      const u = hoist.uniforms, blink = (this.time * 1.1) % 1 < .12 ? 1 : 0;
      u.uDust.value.set(.35, .32, .28, .22); u.uWet.value = ctx.rain;
      u.uUp.value.copy(car.root.visible ? car.uniforms.uUp.value : UP);
      u.uLampLow.value.set(0, lerp(40, 22, night), lerp(30, 14, night), 3); u.uLampHigh.value.set(blink * lerp(40, 14, night), 0, 1, pose.thrust * lerp(105, 58, night));
      u.uGlowA.value.set(.75, .88, 1).multiplyScalar(pose.thrust * lerp(1.2, .13, night)); u.uGlowC.value.set(1, .96, .9).multiplyScalar(lerp(1.5, .5, night));
      hoist.setEnvironment(ctx.environment, ctx.intensity);
      this.#beam(lamps.flood, hoist.root, _a.set(0, .1, -1.2), _b.set(0, -1, .08), .80, night * 34 * (1 - smoothstep(pose.height, 10, 45)), pose.height < 45);
      this.#fires(hoist.root, night, ctx.exposure);
    } else { lamps.flood.visible = false; for (const l of lamps.burn) l.visible = false; }
    this.plumes.update(dt, flight ? hoist.root : null, pose.thrust, planet.atmoDensity || 0, night, pose.height, ctx.front ? this.front : 0);
    this.#place(this.dust.mesh ?? _nobody, patch, _a.set(0, 0, 0), _q.identity(), nav);
    const shade = this.shade.drape(this.scene, this.where === 'ground' && car.root.position.length() < 160 ? chassis : null, patch, light);
    if (shade) this.#place(shade, patch, _a.set(0, 0, 0), _q.identity(), nav);
    this.dust.update(dt, this.where === 'ground' ? chassis : null, patch, light, chassis.gravity);
    if (this.wash.active) {
      // (over the hill and far from where its wash was laid out it stirs nothing there)
      let off = 0; if (flight?.kind === 'job') { flight.pad.toLocal(pose.hoist.position, _a).sub(this.stirred); _c.copy(this.stirred).normalize(); off = _a.addScaledVector(_c, -_a.dot(_c)).length(); }
      this.#blow(dt, ctx, flight ? { lift: pose.thrust * .2 * (1 - smoothstep(off, 12, 40)), height: pose.height + 2, touched: false } : null);
    }
  }

  /** A place over the pad, in the hoist's own axes. */
  #within(p, out) { const { position, quaternion } = this.pose.hoist; return out.copy(p).sub(position).applyQuaternion(_q.copy(quaternion).invert()); }

  #blow(dt, ctx, script) {
    const { hoist } = this;
    this.wash.update(dt, script, { nav: ctx.nav, ship: { group: hoist.root, liftOpen: 1, approachLight: ctx.night * .6 }, light: ctx.light, inFront: ctx.front });
    if (this.wash.jets) this.wash.jets.visible = false;       // those are the ship's, with its glowing grilles; the hoist has its own (plume.js)
  }

  /** The light of the engines, from the middle of their flames: on the country, on what hangs between them and on their own craft. */
  #fires(root, night, exposure = 1.2) {
    const push = this.plumes.thrust, near = root.position.length() < 500, bright = Math.min(lerp(BURN.day, BURN.night, night), lerp(...BURN.print, night ** 3) / Math.max(exposure, 1e-3));
    for (const l of this.lamps.burn) {
      const beat = 1 + .05 * Math.sin(this.time * 29 + l.side * 2) + .035 * Math.sin(this.time * 47 + l.side);
      l.visible = near && push > .04;
      l.intensity = push ** 1.4 * beat * bright;      // (by day it hardly shows, even in the shade of a hill)
      l.position.set(l.side * 3.6, -1.1 - .9 * push, 0).applyQuaternion(root.quaternion).add(root.position);
      l.updateMatrixWorld(true);
    }
  }

  /** A lamp with a cone: `half` its half angle in radians. */
  #beam(lamp, root, from, way, half, power, near) {
    lamp.visible = near && power > .002;      // (by night, with the picture opened up, a fraction of one is a bright lamp)
    if (!lamp.visible) return;
    lamp.position.copy(from).applyQuaternion(root.quaternion).add(root.position);
    way.normalize().applyQuaternion(root.quaternion);
    lamp.intensity = power;
    lamp.userData.cone = (lamp.userData.cone ?? new V()).copy(way);
    lamp.userData.half = half;
    lamp.updateMatrixWorld(true);
  }

  #screens(dt, ctx) {
    const { chassis, patch, displays, stand } = this;
    _a.set(0, 0, -1).applyQuaternion(chassis.quaternion); const grade = Math.asin(clamp(_a.dot(chassis.up), -1, 1)) * 180 / Math.PI;
    _a.set(1, 0, 0).applyQuaternion(chassis.quaternion); const roll = -Math.asin(clamp(_a.dot(chassis.up), -1, 1)) * 180 / Math.PI;
    const up = _c.copy(stand.local).normalize(), e = new V(), n = new V();
    this.walk.frame(up, e, n);
    const nose = _b.set(0, 0, -1).applyQuaternion(stand.quat), heading = (Math.atan2(nose.dot(e), nose.dot(n)) * 180 / Math.PI + 360) % 360;
    const ship = this.parkedShip();
    let home = null;
    if (ship && ship.planet === patch.planet) {
      const to = _d.copy(ship.local).sub(stand.local), side = _a.crossVectors(nose, up).normalize();
      home = { distance: to.length(), bearing: Math.atan2(to.dot(side), to.dot(nose)) };
    }
    const each = MASS * (chassis.gravity + chassis.press) / 6, { input } = chassis;
    displays.update(dt, {
      radio: ctx.radio?.powerOn ? ctx.radio : null,
      speed: chassis.speed, gear: input.hand && Math.abs(chassis.speed) < .5 ? 'P' : chassis.speed < -.3 || input.throttle < 0 ? 'R' : 'D', mode: chassis.afloat ? 'FLOAT' : input.boost ? 'SPRINT' : 'TRAVERSE', clock: ctx.clock?.() ?? '--:--',
      grade, roll, heading, wheels: chassis.wheels.map((w) => ({ q: w.q, load: w.load / each, slip: w.slip, contact: w.contact, angle: w.angle })), slip: Math.max(...chassis.wheels.map((w) => w.slip)), hand: input.hand, afloat: chassis.afloat,
      charge: this.charge, power: this.power, temp: ctx.temperature ?? 12, air: `${(patch.planet.atmoDensity || 0).toFixed(2)} bar`, elevation: stand.local.length() - patch.planet.R - (patch.planet.hasLiquid ? patch.planet.seaLevel : 0),
      ship: home, link: home ? clamp(1 - home.distance / 9000, .1, 1) : 0, at: { x: chassis.position.x, z: chassis.position.z }, ground: (x, z) => patch.land(x, z),
    });
  }

  #hear(dt, ctx) {
    const { chassis, flight, pose, sound, ride } = this;
    const here = this.where !== 'orbit', inside = this.aboard && (ride.view === 'cab' || ride.stage !== 'drive');
    if (here) sound.place(_a.copy(this.car.root.position).applyQuaternion(_q.copy(ctx.nav.quat).invert()), ctx.air, inside);
    const winding = flight && flight.kind !== 'job' && this.where === 'slung' && flight.t > (flight.kind === 'down' ? FALL + .8 : LIFTED) && flight.t < (flight.kind === 'down' ? HANDOVER : LIFTED + 3.2) ? 1 : 0;
    sound.update(dt, { chassis: here ? chassis : null, ground: this.patch.kind, winch: winding, quiet: ctx.paused });
    const shutAt = ride.stage === 'drive' && !ride.closed && ride.door < .02;
    if (shutAt) { ride.closed = true; sound.once('rover_shut', .7); } else if (ride.stage !== 'drive') ride.closed = false;
    this.jets = flight ? { load: pose.thrust * .5, height: pose.height, distance: this.hoist.root.position.length() * 1.25 } : null;
  }

  cue(what) { if (what === 'ask') this.audio.cue?.('recall'); }

  // ---- words ----

  prompt(t, touch) {
    if (this.picking) return this.site.good ? t('rover.promptSend')
      : this.spare ? t('rover.promptSpare', { distance: Math.round(this.spare.local.distanceTo(this.walk.posLocal)) }) : t('rover.why.' + (this.site.why || 'rough'));
    if (this.ride.stage === 'drive') return Math.abs(this.chassis.speed) < 2.5 && this.settled() && this.time - (this.shownFrom ?? this.time) > 12 ? t('rover.promptLeave') : '';
    if (this.aboard) return '';
    return this.door() ? t('rover.promptBoard') : '';
  }
  /** Standing for a moment: not at every bend where it slows down. */
  settled() { const still = Math.abs(this.chassis.speed) < .5; this.stillFrom = still ? this.stillFrom ?? this.time : null; return still && this.time - this.stillFrom > .8; }

  /** What the key would do now: 'call' it down from orbit, 'bring' it here, or it is 'coming'; null when it is at hand or cannot come. */
  get calling() {
    if (this.aboard || this.walk.swimming || this.walk.swimBlend > .3) return null;
    if (!this.ready) return this.wanted ? 'coming' : 'call';
    if (this.errand || this.flight?.kind === 'down' || this.flight?.again) return 'coming';
    if (this.flight) return null;
    if (this.where === 'orbit') return 'call';
    return this.distanceTo(this.walk.planet, this.walk.posLocal) < 12 ? null : 'bring';
  }

  /** null: nothing to say, the walker's own words stand. */
  hint(t) {
    if (this.picking) return t(this.site.good || !this.site.why ? 'rover.hintPick' : this.spare ? 'rover.why.' + this.site.why : this.search?.over ? 'rover.nowhere' : 'rover.hintPick');
    if (this.words && this.time < this.words.until) return t(this.words.key, this.words.vars);
    if (this.ride.stage === 'drive') return this.chassis.lean > 1.2 && this.chassis.grounded < 3 ? t('rover.hintOver') : this.time - (this.shownFrom ??= this.time) < 12 ? t('rover.hintDrive') : '';
    return this.aboard || this.door() ? '' : null;
  }
}
const _hp = new V(), _hook = new V(), _belt = new V(), _ends = [new V(), new V()], _nobody = new THREE.Object3D();
export { AXLES, RADIUS, TRACK };
