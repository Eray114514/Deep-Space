// Living at Tianque: the cabin in the ring, the corridor outside it and the lift down to A01.
//
// Whoever is up here is still in the 'hangar' state with a Departure; while `inside` is true
// their steps, their look and what they can touch are answered here and not on the deck.
// There are two places for the same frame of the plan: the ring, which stands where the
// station has its middle and shows the world below, and the foot of the shaft behind the
// landing door L1 of A01. The car goes from the one to the other while its glass shows
// nothing but shaft, and neither the walker nor the car moves in the frame as it does.
import * as THREE from 'three';
import { PACE } from '../locomotion.js';
import { Rising, STOOD, TIMES as RISES } from './habitat/rising.js';
import { loadHabitat } from './habitat/index.js';
import { TIMES, LENGTH, gone, leaf, speedAt } from './habitat/ride.js';
import { free } from './habitat/walk.js';

const { clamp, smoothstep, smootherstep, degToRad } = THREE.MathUtils;
const V3 = THREE.Vector3, Q = THREE.Quaternion;
const toward = (azimuth, elevation) => new V3(Math.sin(degToRad(azimuth)) * Math.cos(degToRad(elevation)), Math.sin(degToRad(elevation)), -Math.cos(degToRad(azimuth)) * Math.cos(degToRad(elevation)));
// Where the cabin was baked to see the planet and the sun of a morning (habplan.py).
const PLANET = toward(35, -30), SUN = toward(-38, 17), SUNLIGHT = 3.4;
/** The landing door L1 in the frame of the berth. */
export const L1 = Object.freeze({ x: 9.55, y: -22, z: -184.5 });
const CHANGE = 57;                       // metres down the shaft: below the open modules, above the landing
const OUT = -.14, IN = .02;              // across the landing's sill, on the way out and on the way in
const DOOR = { x: 4.4, z: -2.55, near: 1.45, far: 2.1, seconds: 1.15 };
const BED = { u: 3.92, w: -5.475 };       // the edge of it, where one sits
/** The picture the first morning begins with: along the window, the desk and its clock at the end of it. */
export const FILM = { seconds: 7.0, from: new V3(4.05, 1.52, -4.95), to: new V3(4.42, 1.47, -5.22), at: new V3(5.95, 1.17, -7.0), then: new V3(6.02, 1.17, -7.0), fov: 47 };
const CALL = 5.5;                        // seconds until a car that is at the other end is here
const RAISE = 5.0;                       // seconds the shade takes
// On one's back: the head to the wall, the ceiling where the way ahead is, the window on the left.
const LYING = new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V3(0, 0, 1), new V3(-1, 0, 0), new V3(0, -1, 0)));
// (who sits on the edge has the room before them: the space of habitat/rising.js)
const ABOUT = new Q().setFromAxisAngle(new V3(0, 1, 0), Math.PI);
const _e = new THREE.Euler(0, 0, 0, 'YXZ'), _m = new THREE.Matrix4(), UP = new V3(0, 1, 0), _q = new Q(), _q2 = new Q(), _v = new V3(), _w = new V3(), _sun = new V3(), _cross = new V3();

export class HomeStay {
  /** g: { sound(kind, options) } */
  constructor(port, home, g) {
    this.port = port; this.home = home; this.g = g; this.inside = false; this.place = 'ring'; this.velocity = new V3(); this.at = new V3(0, 0, -1); this.eye = PACE.eye;
    this.doors = { cabin: 0, landing: 0, car: 0 }; this.moving = {}; this.car = 'ring'; this.ride = null; this.call = null; this.quiet = 0; this.seconds = 0; this.walked = 0; this.first = false;
    this.frameOf = { quat: new Q(), origin: new V3(), local: new V3(), hidden: false, mount: null, head: null, space: 'home' };
    this.rising = new Rising(); this.head = { eye: this.rising.eye, turn: new Q() }; this.holds = { pose: this.rising.pose, grip: [0, 0] };
    // { stage: 'picture' (nobody is there yet), 'lying', 'up', 'seated' or 'off', t: since lying down, k: seconds into the stage, from }
    this.bed = null;
    this.lamps = { ceiling: 1, bed: 1, desk: 1 }; this.shade = 1; this.wants = { shade: 1, lamps: 1 };
    this.ring = new THREE.Group(); this.foot = new THREE.Group(); this.ring.name = 'Tianque / living ring'; this.foot.name = 'Tianque / foot of the lift'; this.ring.add(home.root, home.lift);
    const gate = port.gatePose(port.bay.id); this.foot.quaternion.copy(gate.quaternion); this.foot.position.set(L1.x, L1.y, L1.z).applyQuaternion(gate.quaternion).add(gate.position);
    port.group.add(this.ring, this.foot); this.ring.visible = this.foot.visible = false; port.stay = this;
    this.leaves = [['liftup', 'LandingUp'], ['liftlow', 'LandingLow']].map(([end, like]) => { const mesh = port.rooms?.meshes.find(({ name }) => name.endsWith(end)); return mesh && { mesh, y: mesh.position.y, travel: home.moves?.[like]?.slide[1] ?? 0 }; });
    this.beyond = port.rooms?.meshes.filter(({ userData }) => userData?.deck) ?? [];
  }

  // ---- where that is -----------------------------------------------------------------
  get frame() { return this.place === 'ring' ? this.ring : this.foot; }
  quaternion(out) { return out.copy(this.port.group.quaternion).multiply(this.frame.quaternion); }
  toWorld(local, out) { return out.copy(local).applyQuaternion(this.frame.quaternion).add(this.frame.position).applyQuaternion(this.port.group.quaternion).add(this.port.posUniv); }
  /** Nothing of the port itself is in sight. */
  get away() { return this.inside && this.place === 'ring'; }
  get lying() { return !!this.bed; }
  /** Minutes into the day by the clocks of the port. (Away from the ring nothing here is counted on, but the hour is.) */
  get clock() { return (this.minutes ?? 462) + this.seconds / 60 + (this.inside ? 0 : (performance.now() - (this.left ?? performance.now())) / 6e4); }
  /** On the edge of the bed, with both hands free. */
  get seated() { return this.bed?.stage === 'seated'; }
  get inCar() { return this.inside && this.at.z > .52; }
  get cabin() { return this.inside && this.place === 'ring' && this.at.z < -2.7 && this.at.x > 2.9 && this.at.x < 8.4; }

  // The ring is turned so that the world lies below the window and the sun of the moment comes in as it was baked.
  #turn() {
    const { port } = this, back = _q.copy(port.group.quaternion).invert(), world = _v.copy(port.planet.posUniv).sub(port.posUniv).applyQuaternion(back).normalize(), sun = _sun.copy(port.material.uniforms.sun.value).applyQuaternion(back);
    const turn = this.ring.quaternion.setFromUnitVectors(PLANET, world), flat = (v) => v.addScaledVector(world, -v.dot(world)).normalize(), a = flat(_w.copy(SUN).applyQuaternion(turn)), b = flat(sun);
    turn.premultiply(_q2.setFromAxisAngle(world, Math.atan2(_cross.crossVectors(a, b).dot(world), a.dot(b))));
  }

  // ---- coming and going ----------------------------------------------------------------
  /** Where one is in here, for a page that is to begin there (come-back.js). Of a ride, where it began. */
  whereabouts() { const { at, bed, ride } = this; return bed ? { bed: true } : { place: ride ? ride.down ? 'ring' : 'a01' : this.place, at: [at.x, at.z] }; }
  /** There again, by day, with everything still. */
  putBack(crew, { bed, place = 'ring', at = [0, -1] }) {
    if (bed) {                                                          // (awake, with the shade up, looking where one looked)
      const { yaw, pitch } = crew; this.liedown(crew, { night: 0 }); this.bed.t = 3; this.shade = this.raise = this.wants.shade = 1; crew.yaw = yaw; crew.pitch = pitch; return this.walk(0, {}, crew);
    }
    this.bed = this.ride = this.call = null; this.moving = {}; this.inside = true; this.walked = 0; this.#put(place); this.#turn(); this.at.set(at[0], 0, at[1]); this.velocity.setScalar(0); crew.velocity.setScalar(0);
    const open = +this.inCar; this.doors = { cabin: 0, landing: open, car: open }; this.lamps = { ceiling: 1, bed: 1, desk: 1 }; this.shade = this.raise = 1; this.wants = { shade: 1, lamps: 1 }; this.#car(place); this.#hang(); this.walk(0, {}, crew);
  }
  /** The room before anybody wakes in it, as the first morning shows it. minutes: on the clock. */
  picture(crew, minutes) { this.minutes = minutes; this.seconds = 0; this.liedown(crew, { night: 1e3 }); this.bed.stage = 'picture'; this.walk(0, {}, crew); }
  /** What the clock on the desk says. */
  hour(minutes) { this.minutes = minutes; this.seconds = 0; this.home.page.redraw({ minutes }); }
  /** In bed, with the room dark. night: seconds it stays so; morning: the shade is where it was. */
  liedown(crew, { night = 2.2, slept = 0, morning = false } = {}) {
    this.minutes = (this.minutes ?? 462) + this.seconds / 60 + slept * 60; this.seconds = 0;          // (the clock on the desk)
    this.inside = true; this.walked = 0; this.#put('ring'); this.#turn(); this.bed = { stage: 'lying', t: 0, k: 0, night }; this.at.set(BED.u, 0, BED.w); this.velocity.setScalar(0); crew.velocity.setScalar(0);
    crew.yaw = .60; crew.pitch = -.38;            // (the head turned to the window: the shade goes up on the world)
    if (!morning) { this.shade = this.raise = 0; this.wants = { shade: 0, lamps: 0 }; } this.lamps = { ceiling: 0, bed: 0, desk: 0 }; this.doors = { cabin: 0, landing: 0, car: 0 }; this.moving = {}; this.ride = this.call = null; this.car = 'ring';
    this.home.set({ metres: 0, away: false }); this.home.page.redraw({ moving: 0, floor: 'R', minutes: this.minutes, ...this.g.plate?.() }); this.#hang(); this.walk(0, {}, crew);
  }
  // What has been photographed is on the wall when one comes home
  async #hang() { const photos = await this.g.photos?.().catch(() => null); if (photos) await this.home.photographs.hang(photos); }
  /** The name on the door, when it is another. */
  rename() { const plate = this.g.plate?.(), key = JSON.stringify(plate); if (key !== this.plated) { this.plated = key; this.home.page.redraw(plate); } }
  /** A lamp by the bed, for whoever has something to read. */
  light() { if (this.bed && this.wants.lamps < .5) { this.wants.lamps = .5; this.g.sound('lamp'); } }
  rise(crew) {
    const { bed } = this; if (bed?.stage !== 'lying') return false;
    bed.stage = 'up'; bed.k = 0; bed.from = new Q().copy(LYING).multiply(_q.setFromEuler(_e.set(crew.pitch, crew.yaw, 0))); this.wants.lamps = .5; if (!this.wants.shade) { this.wants.shade = 1; this.g.sound('shade'); } this.g.sound('sheets'); return true;
  }
  stand() { const { bed } = this; if (!this.seated) return false; bed.stage = 'off'; bed.k = 0; this.wants.lamps = 1; this.g.sound('feet'); return true; }
  #put(place) {
    this.place = place; this.port.away = this.away; const { lift } = this.home; if (lift.parent !== this.frame) this.frame.add(lift);
  }
  /** Out on the deck of A01: the walker is the Departure's again. */
  #leave(crew) { this.inside = false; crew.eye.set(L1.x + this.at.x, crew.bay.sill + PACE.eye, L1.z + this.at.z); crew.yaw -= Math.PI; crew.velocity.copy(this.velocity); this.quiet = 0; this.port.away = false; this.g.left?.(); }
  /** From the deck into the car. True if the step was taken over. */
  board(crew) {
    if (this.inside || this.car !== 'a01' || this.doors.landing < .8) return false; const x = crew.eye.x - L1.x, z = crew.eye.z - L1.z; if (z < IN - .1 || Math.abs(x) > .5) return false;
    this.inside = true; this.#put('a01'); this.at.set(x, 0, Math.max(z, OUT + .06)); this.velocity.copy(crew.velocity); crew.yaw += Math.PI; return true;
  }

  // ---- doors and the lift ----------------------------------------------------------------
  #swing(name, open, seconds) { const m = this.moving[name]; if ((m ? m.to : this.doors[name]) === +open) return false; this.moving[name] = { from: this.doors[name], to: +open, t: 0, seconds }; return true; }
  #landing(open) { const seconds = open ? TIMES.open : TIMES.shut, did = this.#swing('landing', open, seconds); this.#swing('car', open, seconds); if (did) this.g.sound(open ? 'lift-open' : 'lift-shut'); this.quiet = 0; }
  /** The car is sent for, from the side one is on. */
  summon() {
    const here = this.inside ? this.place : 'a01'; if (this.ride || this.call) return false;
    if (this.car === here) this.#landing(true); else { this.call = { to: here, t: 0 }; this.g.sound('lift-call'); } return true;
  }
  go() { if (this.ride || !this.inCar) return false; this.ride = { down: this.place === 'ring', phase: 'shut', t: 0, drawn: -1 }; this.g.sound('lift-call'); this.#landing(false); return true; }

  #works(dt, crew) {
    const { doors, moving, home } = this;
    for (const [name, m] of Object.entries(moving)) {
      m.t += dt; const lag = name === 'landing' ? TIMES.lead : 0; doors[name] = m.from + (m.to - m.from) * leaf(Math.max(0, m.t - lag), m.seconds); if (m.t >= m.seconds + lag) { doors[name] = m.to; delete moving[name]; }
    }
    if (this.call && (this.call.t += dt) > CALL) { this.car = this.call.to; this.call = null; this.#car(this.car); this.g.sound('lift-here'); this.#landing(true); }
    const { ride } = this;
    if (ride) {
      ride.t += dt;
      if (ride.phase === 'shut' && ride.t > TIMES.shut + TIMES.lead + TIMES.hold) { ride.phase = 'run'; ride.t = 0; this.car = 'shaft'; this.g.sound('lift-run', { seconds: TIMES.ride }); }
      else if (ride.phase === 'run') {
        const m = gone(Math.min(ride.t, TIMES.ride)), metres = ride.down ? m : LENGTH - m; home.set({ metres }); const place = metres > CHANGE ? 'a01' : 'ring'; if (place !== this.place) { this.#put(place); if (place === 'ring') { this.#turn(); this.#hang(); } this.g.changed?.(); }
        { const mark = Math.round(metres / LENGTH * 12); if (mark !== ride.drawn) { ride.drawn = mark; home.page.redraw({ moving: mark / 12, floor: metres < LENGTH / 2 ? 'R' : '01' }); } }
        if (ride.t >= TIMES.ride) { ride.phase = 'settle'; ride.t = 0; this.#car(ride.down ? 'a01' : 'ring'); }
      } else if (ride.phase === 'settle' && ride.t > TIMES.settle) { this.ride = null; this.g.sound('lift-here'); this.#landing(true); this.g.arrived?.(this.car); }
    }
    // nobody near: the doors do not stay open
    const x = this.inside ? this.at.x : crew.eye.x - L1.x, z = this.inside ? this.at.z : crew.eye.z - L1.z, near = Math.hypot(x, z) < 2.6 || this.inCar; this.quiet = near ? 0 : this.quiet + dt;
    if (doors.landing === 1 && !ride && this.quiet > 3) this.#landing(false);
    if (this.inside && this.place === 'ring' && !this.bed) {
      const far = Math.hypot(this.at.x - DOOR.x, this.at.z - DOOR.z), open = moving.cabin ? moving.cabin.to : doors.cabin;
      if (!open && far < DOOR.near && this.#swing('cabin', true, DOOR.seconds)) this.g.sound('cabin-open'); else if (open && far > DOOR.far && this.#swing('cabin', false, DOOR.seconds)) this.g.sound('cabin-shut');
    }
  }
  #car(at) { this.car = at; this.home.set({ metres: at === 'ring' ? 0 : LENGTH, away: at !== 'ring' }); this.home.page.redraw({ moving: at === 'ring' ? 0 : 1, floor: at === 'ring' ? 'R' : '01' }); if (!this.inside) { const { lift } = this.home, to = at === 'ring' ? this.ring : this.foot; if (lift.parent !== to) to.add(lift); } }
  /** Metres a second the car is going. */
  get speed() { return this.ride?.phase === 'run' ? speedAt(this.ride.t) : 0; }

  // ---- every frame --------------------------------------------------------------------------
  /** On the deck: only what works by itself. */
  idle(dt, crew) { this.crew = crew; this.#works(dt, crew); this.#show(dt); }

  /** crew: the Departure, whose yaw and pitch are used in the frame of the plan while one is in here. */
  walk(dt, keys, crew) {
    const { at, view = crew.view, velocity } = this; this.crew = crew; this.#works(dt, crew);
    if (this.bed) this.#bed(dt, keys, crew);
    else {
      view.walkVelocity.copy(velocity); if (dt > 0) view.beginDeckStep(dt, keys, crew.yaw, false);
      const dx = view.walkVelocity.x * dt, dz = view.walkVelocity.z * dt, x = at.x, z = at.z, may = (u, v) => free(this.home, u, v, this.doors);
      if (may(x + dx, z + dz)) { at.x += dx; at.z += dz; } else if (may(x + dx, z)) at.x += dx; else if (may(x, z + dz)) at.z += dz;
      this.walked += Math.hypot(at.x - x, at.z - z); view.finishDeckStep(dt, at.x - x, at.z - z, this.cabin ? 'rug' : 'deck'); velocity.copy(view.walkVelocity);
      if (this.place === 'a01' && at.z < OUT && !this.ride) { this.#leave(crew); this.#show(dt); return crew.walk(0, {}); }
      this.#look(crew, _v.set(at.x, PACE.eye, at.z), _q.setFromEuler(_e.set(crew.pitch, crew.yaw, 0)));
    }
    this.#show(dt); return false;
  }
  #look(crew, eye, turn) {
    const { nav } = crew; this.toWorld(eye, nav.pos); this.quaternion(nav.quat).multiply(turn);
    // (for what is told by where one is on the deck: far from the ship, or at the lift)
    if (this.place === 'ring') crew.bodyPos.set(0, -1, 4000); else crew.bodyPos.set(-(L1.x + eye.x), crew.bodyPos.y, crew.stand - L1.z - eye.z);
  }

  /** The body as rising.js has it, and the eye where that puts it. turn: the way the eye looks. */
  #lie(crew, dt, state, turn) {
    const { rising, head } = this; head.turn.copy(ABOUT).invert().multiply(turn); const { x, y, z } = rising.lay({ ...state, gaze: head.turn, dt }).eye;
    this.#look(crew, _v.set(BED.u - x, y, BED.w - z), turn);
  }
  #bed(dt, keys, crew) {
    const { bed } = this; if (this.g.awake?.() ?? true) bed.t += dt;
    if (bed.t > bed.night && !this.wants.shade) { this.wants.shade = 1; this.g.sound('shade'); }
    if (bed.stage === 'picture') {
      bed.k += dt; const k = smootherstep(bed.k / FILM.seconds, -.35, 1.35), breath = .5 * Math.sin(bed.k * .9); _v.copy(FILM.from).lerp(FILM.to, k); _v.y += .0016 * breath; _w.copy(FILM.at).lerp(FILM.then, k);
      this.#look(crew, _v, _q.setFromRotationMatrix(_m.lookAt(_v, _w, UP))); return;
    }
    if (bed.stage === 'lying') {
      crew.yaw = clamp(crew.yaw, -1.05, 1.25); crew.pitch = clamp(crew.pitch, -1.05, .55);
      if (dt > 0 && bed.t > bed.night && (keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD)) this.rise(crew);
      this.#lie(crew, 1, { up: 0, breath: Math.sin(bed.t * 1.45) }, _q.copy(LYING).multiply(_q2.setFromEuler(_e.set(crew.pitch, crew.yaw, 0)))); return;
    }
    bed.k += dt;
    if (bed.stage === 'up') {
      // up on a hand, and the feet over the edge; the eyes go from where they were to what the legs do
      const k = clamp(bed.k / RISES.up, 0, 1); this.rising.look(k, _q2).premultiply(ABOUT);
      this.#lie(crew, dt, { up: k, breath: Math.sin(bed.t * 1.45) * (1 - .5 * k) }, _q.copy(bed.from).slerp(_q2, smootherstep(k, 0, .46)));
      if (k >= 1) { bed.stage = 'seated'; bed.k = 0; crew.yaw = Math.PI - .22; crew.pitch = -.34; if (this.first) this.g.seated?.(); } return;
    }
    // (who sits turns the head, and no more; who tries to go on is told how)
    const round = crew.yaw; crew.yaw = clamp(round, Math.PI - 1.75, Math.PI + 1.75); bed.strained = round === crew.yaw ? Math.max(0, (bed.strained ?? 0) - dt) : 4; crew.pitch = clamp(crew.pitch, -1.15, .85);
    if (bed.stage === 'seated') {
      // (only the first morning has something to sit there for)
      if (!this.first || dt > 0 && bed.k > .6 && !this.g.busy?.() && (keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD)) this.stand();
      crew.pitch += .22 * dt * Math.max(0, 1 - bed.k / 1.1); this.#lie(crew, dt, { breath: .5 * Math.sin(bed.t * 1.45) }, _q.setFromEuler(_e.set(crew.pitch, crew.yaw, 0))); return;
    }
    // (down at the feet, as the weight comes over them)
    const k = clamp(bed.k / RISES.off, 0, 1); this.#lie(crew, dt, { off: k }, _q.setFromEuler(_e.set(Math.max(-1.2, crew.pitch - .30 * Math.sin(Math.PI * Math.min(1, k * 1.15)) ** 2), crew.yaw, 0)));
    if (k >= 1) { this.bed = null; this.at.set(BED.u, 0, BED.w + STOOD); this.velocity.setScalar(0); }
  }

  #show(dt) {
    const { home, wants, lamps, port } = this, to = (v, k, rate) => (v < k ? Math.min(k, v + rate * dt) : Math.max(k, v - rate * dt)); this.seconds += dt; this.left = performance.now();
    this.raise = to(this.raise ?? this.shade, wants.shade, 1 / RAISE); this.shade = smootherstep(this.raise, 0, 1);
    // the one by the bed first, then the desk, then the room
    lamps.bed = to(lamps.bed, wants.lamps > .1 ? 1 : 0, 1.2); lamps.desk = to(lamps.desk, wants.lamps > .7 && lamps.bed > .9 ? 1 : 0, 1.1); lamps.ceiling = to(lamps.ceiling, wants.lamps > .7 && lamps.desk > .4 ? 1 : 0, .42);
    const smooth = (v) => smoothstep(v, 0, 1), sun = _sun.copy(port.material.uniforms.sun.value).applyQuaternion(_q.copy(port.group.quaternion).multiply(this.ring.quaternion).invert()), flux = port.material.uniforms.flux.value, bright = Math.max(flux.x, flux.y, flux.z);
    home.state.sun.direction.copy(sun); home.state.sun.colour.setRGB(flux.x, flux.y, flux.z).multiplyScalar(1 / Math.max(bright, 1e-4)); home.state.sun.strength = SUNLIGHT * clamp(bright / 1.42, 0, 1);
    const day = .10 + .90 * smoothstep(port.material.uniforms.up.value.dot(port.material.uniforms.sun.value), -.25, .35);       // (the world below has its nights)
    const below = this.car === 'a01';
    home.set({ shade: this.shade, cabinDoor: this.doors.cabin, landing: below ? 0 : this.doors.landing, carDoor: this.doors.car, lights: { cabin: { ceiling: smooth(lamps.ceiling), bed: smooth(lamps.bed), desk: smooth(lamps.desk), window: day }, hall: { lamps: 1, window: day }, shaft: { ring: 1, space: day } } });
    home.update(this.seconds); for (const leaf of this.leaves) if (leaf) leaf.mesh.position.y = leaf.y + leaf.travel * (below ? this.doors.landing : 0);
    this.ring.visible = this.away; this.foot.visible = this.place === 'a01' && this.inside || !this.inside && below && this.doors.landing > 0; home.root.visible = this.away;
    if (!this.inside) port.away = false;
    // The shaft stands where the flight deck is. Whoever can look into the one cannot look through the gate at the other.
    const crowded = this.inside ? this.place === 'a01' : this.foot.visible && !this.#gateway(); for (const mesh of this.beyond) mesh.visible = !crowded;
    if (home.state.trunk !== (crowded || this.away)) home.set({ trunk: crowded || this.away });
  }
  /** Does one see the flight deck from here: through the pressure gate, or standing beyond it? (from beside it the near corner of its frame is in the way) */
  #gateway() { const { x, z } = this.crew?.eye ?? { x: 0, z: -205 }, off = Math.abs(x) - 4.6, back = -184 - z - 3.3; return z > -184 || off <= 0 || off <= 1.165 * back; }

  /** What one can do where one is, and what it is called. */
  offer() {
    if (this.seated) return this.first && this.bed.k > 1 ? { id: this.bed.strained > 0 ? 'standRound' : 'stand', do: () => this.stand() } : null;
    if (this.bed) return this.bed.stage === 'lying' && this.bed.t > this.bed.night + 1.2 ? { id: 'rise', do: (crew) => this.rise(crew) } : null;
    if (this.ride || this.call) return null;
    if (this.inCar) return { id: this.place === 'ring' ? 'down' : 'up', do: () => this.go() };
    if (this.place === 'ring' && Math.hypot(this.at.x, this.at.z + .45) < 1.15 && this.doors.landing < .1) return { id: 'call', do: () => this.summon() };
    if (this.place === 'ring' && this.walked > 2.5 && Math.hypot(this.at.x - 4.1, this.at.z + 5.0) < .85) return { id: 'sleep', do: () => this.g.sleep?.() };
    return null;
  }
  /** The same from the deck of A01. */
  offerBelow(eye) { return !this.inside && !this.call && !this.ride && this.doors.landing < .1 && Math.hypot(eye.x - L1.x, eye.z - L1.z) < 2.1 ? { id: 'call', do: () => this.summon() } : null; }

  /** For the body: the frame it stands in, about the eye. */
  bodyFrame(navPos, out = this.frameOf) {
    const quat = this.quaternion(out.quat), origin = this.toWorld(_v.setScalar(0), out.origin).sub(navPos);
    const { bed } = this; out.local.set(this.at.x, 0, this.at.z); out.space = 'home';
    out.hidden = bed?.stage === 'picture'; out.mount = bed ? this.holds : null; out.head = bed ? this.head : null;
    if (bed) { quat.multiply(ABOUT); this.toWorld(_w.set(BED.u, 0, BED.w), origin).sub(navPos); out.local.setScalar(0); out.space = 'mount'; }
    return out;
  }
  /** How bright it is about one, 0 to 1. */
  get lit() { return this.place === 'a01' || !this.cabin ? .75 : .06 + .18 * this.lamps.bed + .44 * this.lamps.ceiling + .30 * this.shade; }

  dispose() { for (const mesh of this.beyond) mesh.visible = true; this.ring.removeFromParent(); this.foot.removeFromParent(); this.home.dispose(); }
}

export async function homeStay(port, g, options) { const home = await loadHabitat(options); return new HomeStay(port, home, g); }
