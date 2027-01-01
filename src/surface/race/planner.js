// Asks for races without the game waiting for them (planner-worker.js), and keeps those found.
import { Vector3 } from 'three';
import { scriptBack, scriptLost } from '../../worker-loss.js';
import { revive } from './course.js';

const KEPT = 12, AGAIN = 260;                      // courses kept; metres from where it was asked last within which the answer is the same
const _v = new Vector3();

/** What a thread has to know of a planet to read its hills. */
export function worldOf(planet) {
  const { snow, snowLine, capLat, slopeLo, slopeHi, forest } = planet.pal ?? {};
  return { snapshot: planet.createGridSnapshot(), more: { gravity: planet.gravity, landTCurve: planet.landTCurve ?? null, pal: { snow: !!snow, snowLine, capLat, slopeLo, slopeHi, forest: !!forest } } };
}
/** What of the stones it has to know: as rock-stream.js tells its own. */
export function stonesOf(rocks, planet) {
  if (rocks?.planet !== planet || !rocks.roles) return null; const plain = ({ id, role, flat, wood, longest, footprint, reach, sight, about }) => ({ id, role, flat, wood, longest, footprint, reach, sight, about: { size: about.size } });
  return { roles: Object.fromEntries(Object.entries(rocks.roles).map(([role, list]) => [role, list.map(plain)])), tiers: rocks.tiers.map(({ cell, lanes, salt, litter, blocks, least, most }) => ({ cell, lanes, salt, litter, blocks, least, most })) };
}

export class Planner {
  /** rocks: the RockField; flora: the far flora with its field; keyOf(planet); known(planet), ridden(planet): directions of slopes that are known, and of races that were ridden; kit: of another sport, with its own findCourse, planned, revive and worker(). */
  constructor({ rocks = null, flora = null, keyOf, known = () => [], ridden = () => [], kit = null }) { Object.assign(this, { rocks, flora, keyOf, known, ridden, kit }); this.serial = 0; this.asked = null; this.answers = []; this.waiting = new Map(); }

  /** The answer for a place, if it is there: { course (null: there is none), far }, else undefined. */
  answered(planet, dir) { const key = this.keyOf(planet); return this.answers.find((a) => a.key === key && a.planet === planet && a.at.angleTo(dir) * planet.R < AGAIN); }
  get busy() { return this.waiting.size > 0; }

  /** Looked for from there: a promise of { course, far }. exact: a race that was agreed on, from that very place. */
  find(planet, dir, { reach, exact = false } = {}) {
    const had = exact ? null : this.answered(planet, dir); if (had) return Promise.resolve(had); const at = new Vector3().copy(dir).normalize(), key = this.keyOf(planet);
    for (const w of this.waiting.values()) if (w.planet === planet && !exact && w.at.angleTo(at) * planet.R < AGAIN) return w.promise;
    let done; const promise = new Promise((resolve) => { done = resolve; }), serial = ++this.serial, plain = (v) => ({ x: v.x, y: v.y, z: v.z });
    const ask = { serial, key, dir: plain(at), rocks: stonesOf(this.rocks, planet), trees: this.trees(planet, at), known: this.known(planet).map(plain), ridden: this.ridden(planet).map(plain), exact, reach };
    this.waiting.set(serial, { planet, key, at, promise, done, ask }); this.#send(planet, key, ask); return promise;
  }

  /** The trees within two kilometres that stand in or near snow, if the woods are told that far. */
  trees(planet, dir) {
    const { flora } = this; if (flora?.planet !== planet || !flora.field?.nearby || !flora.field.cells?.length) return []; const kinds = flora.speciesForField(planet), at = _v.copy(dir).setLength(planet.surfaceRadius(dir)), out = [];
    for (const { root, species, width } of flora.field.nearby(at, 1500, 1, flora.density)) { if (out.length > 6000) break; if (!this.kit?.anyTree && !((planet.snowWeightAt?.(root.clone().normalize(), root.length() - planet.R) ?? 1) > .3)) continue; const radius = (kinds[species]?.trunkRadius ?? .3) * width; if (radius > .075) out.push({ root: { x: root.x, y: root.y, z: root.z }, radius }); }
    return out;
  }

  #send(planet, key, ask) {
    const { worker } = this; if (!worker && !this.#start()) { this.#here(planet, ask); return; }
    if (this.told !== planet) { this.told = planet; this.worker.postMessage({ world: { key, ...worldOf(planet) } }); } this.worker.postMessage(ask);
  }
  #start() {
    if (typeof Worker === 'undefined') return null; const url = this.kit?.worker() ?? new URL('./planner-worker.js', import.meta.url); url.search = new URL(import.meta.url).search; const worker = this.worker = new Worker(url, { type: 'module' }); this.told = null; let heard = false;
    worker.onmessage = ({ data }) => { heard = true; this.#hears(data); };
    worker.onerror = (event) => {
      if (this.worker !== worker) return; worker.terminate(); this.worker = null; const again = () => { for (const { planet, key, ask } of this.waiting.values()) this.#send(planet, key, ask); };
      if (!heard && scriptLost(event)) { scriptBack(url, this.losses = (this.losses ?? -1) + 1).then(again, () => {}); return; } console.warn('race planner:', event?.message); for (const w of [...this.waiting.values()]) this.#hears({ serial: w.ask.serial, failed: 'lost' });
    };
    return worker;
  }
  // (without threads, all at once: the tests do it so)
  async #here(planet, ask) { const { findCourse, planned } = this.kit ?? await import('./course.js'), { course, far } = findCourse(planet, ask.dir, ask); this.#hears({ serial: ask.serial, course: course && planned(course), far }); }

  #hears({ serial, course, far, failed }) {
    const w = this.waiting.get(serial); if (!w) return; this.waiting.delete(serial); if (failed && failed !== 'lost') console.warn('race planner:', failed);
    const answer = { key: w.key, planet: w.planet, at: w.at, course: course ? (this.kit?.revive ?? revive)(w.planet, course) : null, far: course ? far : Infinity }; if (!failed) { this.answers.unshift(answer); this.answers.length = Math.min(this.answers.length, KEPT); } w.done(answer);
  }
}
