// Races that somebody has asked one to. The hill is chosen beforehand: once one is near it the
// way down is worked out, its start stands lit with those who ride along beside it, and what is
// to be ridden lies there. Whoever walks up to it is in the race, and that is all there is to do.
// What one begins oneself, on any other hill, is none of this (race.js).
import { Vector3 } from 'three';
import { slotOf } from './rivals.js';

// Metres from the start: within which it is pointed at; the hill is read; what is laid there would be seen; one on foot is told; and beyond which it is over
const SHOWN = 4200, NEAR = 2500, SEEN = 260, TOLD = 320, GONE = 9000;
const PATIENCE = 12;                        // seconds the stones and trees of the place are waited for
const OVER = 120, AHEAD = 700;              // metres over the ground that a ship hangs there, and how far down the hill she looks
const _a = new Vector3(), _b = new Vector3(), _at = new Vector3();
const unit = ([x, y, z]) => new Vector3(x, y, z).normalize();

export class RaceMeet {
  /**
   * g: { asked(): [{ id, key, dir: [x, y, z], sport, place, stand, way }] of races that are still to be ridden, key(planet),
   *      here(): { planet, at (planet-local), foot } or null where one is on no world just now, races: { board, bike }, known(planet): its stones and trees are there,
   *      idle(): one on foot may be led, free(course, planet): as a BoardRace has it, barren(id): there is no race to be had there }
   */
  constructor(g) { this.g = g; this.order = null; this.wait = 0; this.views = new Map(); this.none = new Set(); this.early = new Map(); }

  get race() { return this.order && this.g.races[this.order.sport]; }

  /** Once a frame, before the races. */
  update(dt) {
    const here = this.g.here(); if ((this.wait -= dt) <= 0 || this.order && here && here.planet !== this.order.planet) { this.wait = .5; this.#chooses(here); }
    const { order } = this; if (!order) return; if (!here) { order.far = Infinity; order.idle = false; return; } order.far = here.at.distanceTo(order.spot); order.idle = here.foot && this.g.idle();
    if (!order.course) { this.#reads(order, dt); return; }
    this.#lays(order, here); if (here.foot && order.far < TOLD && !order.told && !this.race.on) { order.told = true; this.race.say('race.meetHint', null, 10); }
  }

  #chooses(here) {
    // (nowhere for a moment, on the way between two places: what lies there goes on lying there)
    const { g, order } = this, asked = g.asked(); if (!here) { if (order && !asked.some(({ id }) => id === order.id)) this.#leaves(); return; }
    const key = g.key(here.planet), list = asked.filter((one) => one.key === key && g.races[one.sport] && !this.none.has(one.id));
    const spotOf = ({ dir }) => { const d = unit(dir); return d.multiplyScalar(here.planet.surfaceRadius(d)); };
    this.#foresees(here.planet, list);
    if (order && here.planet === order.planet && order.spot.distanceTo(here.at) < GONE && list.some(({ id }) => id === order.id)) return;
    if (order) this.#leaves(); let best = null, least = SHOWN; for (const one of list) { const spot = spotOf(one), far = spot.distanceTo(here.at); if (far < least) { least = far; best = { ...one, spot }; } }
    if (!best) return; this.order = { ...best, planet: here.planet, far: least, idle: false, asked: false, course: null, since: 0 };
  }

  // Where no trees grow there is nothing to be waited for near the hill: its way down is worked out on the flight there
  #foresees(planet, list) {
    const { g, early } = this; if (planet.type !== 'barren' || !g.known(planet)) return;
    for (const { id, sport, dir } of list) if (early.get(id)?.planet !== planet) early.set(id, { planet, found: this.#found(g.races[sport], planet, dir) });
  }
  #found(race, planet, dir) { return race.planner.find(planet, unit(dir), { exact: true }); }

  /** The hill is looked over, once its stones and trees are known. */
  #reads(order, dt) {
    const { g, race } = this; void race.run.load(); if (order.asked || order.far > NEAR || (order.since += dt) < PATIENCE && !g.known(order.planet)) return; order.asked = true;
    const early = this.early.get(order.id); (early?.planet === order.planet ? early.found : this.#found(race, order.planet, order.dir)).then(({ course }) => {
      if (this.order !== order) return; if (!course) { this.none.add(order.id); this.#leaves(); g.barren?.(order.id); return; }
      const { chart } = course, slot = slotOf(course, 0), p = course.line.at(course.start.s); order.course = course;
      order.spot = chart.toLocal({ x: slot.x, y: chart.snow(slot.x, slot.z), z: slot.z }, new Vector3()); order.nose = new Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw)).applyQuaternion(chart.turnAt(slot.x, slot.z)); race.expects(order);
    });
  }

  /** What is ridden lies at the start: from before anybody could see it, or else it is sent down there. */
  #lays(order, here) {
    const { run } = this.race; if (!run.ready || run.stage || run.work || run.due) return; const { planet, spot, nose, far } = order;
    if (run.where !== 'orbit') {
      const lies = run.spot(planet); if (lies && lies.distanceTo(spot) < 6) return;
      // (left somewhere else, it is taken from there when nobody is near; near by, whoever left it has it)
      if (far > SEEN && (!lies || here.at.distanceTo(lies) > SEEN)) run.stow(); return;
    }
    if (far > SEEN) run.lays(planet, spot, nose); else if (here.foot && this.g.free(order.course, planet)) run.brings(spot, nose);
  }

  /** It has been ridden, or nobody asks any more, or one is off somewhere else. */
  #leaves() {
    const { order, race } = this, { run } = race; this.order = null; if (race.agreed === order) race.expects(null); if (!run.kept) return; run.kept = false;
    if (!run.touched && !run.stage) { if (order.far > SEEN && !run.work) run.stow(); else run.farewell(); }
  }

  /** Where it begins, for the mark in the picture: { at (in the universe), metres }; null where there is none about, or it has begun. */
  mark(planet, from) { const { order } = this; if (!order || order.planet !== planet || this.race.on) return null; planet.localPositionToWorld(_a.copy(order.spot), _at); return { at: _at, metres: _at.distanceTo(from) }; }
  /** Whether a place is where it begins. */
  isAt(planet, dir) { const { order } = this; return !!order && order.planet === planet && _a.copy(order.spot).normalize().angleTo(_b.copy(dir)) * planet.R < 400; }

  /** Where a ship is to hang for it, over ground she can be set down on beside the way: as falls.js tells it of a waterfall; or null. */
  view(planet, dir) {
    const key = this.g.key(planet), one = this.g.asked().find((job) => job.key === key && job.stand && unit(job.dir).angleTo(_b.copy(dir)) * planet.R < 200); if (!one) return null;
    let view = this.views.get(one.id); if (view?.planet !== planet) {
      const stand = unit(one.stand), water = unit(one.dir); if (one.way) water.addScaledVector(unit(one.way), AHEAD / planet.R).normalize(); water.multiplyScalar(planet.surfaceRadius(water));
      this.views.set(one.id, view = { planet, stand, over: planet.surfaceRadius(stand) - planet.R + OVER, water });
    } return view;
  }
}
