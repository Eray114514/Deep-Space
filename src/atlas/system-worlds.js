// The planets of a system on the chart, for their maps. Those of the system one is in are
// there already. One of another system is made when its map is asked for, from the same
// catalogue entry the game will make it from, and is let go again once the map is drawn.
import { Vector3 } from 'three';
import { Planet } from '../planet.js';
import { landformReady, landformSpec } from '../landform/world.js';

const KEPT = 2, APART = 90;     // ms between two that are made, that the chart keeps moving

export class SystemWorlds {
  // live(starId, bodyId): the planet, where one is in that system. tuning(starId, bodyId): as for a visit.
  constructor({ live, tuning }) { this.live = live; this.tuning = tuning; this.made = new Map(); this.next = 0; }

  /** The planet of a catalogue entry, or null for as long as its land is still being worked out. */
  planet(starId, body) {
    const here = this.live(starId, body.bodyId); if (here) return here;
    const key = `${starId}/${body.bodyId}`, kept = this.made.get(key); if (kept) return kept;
    const tuning = this.tuning(starId, body.bodyId), { formation, seed, type, radius } = body;
    if (!landformReady(landformSpec({ seed, R: radius, type, formation, tuning: tuning ?? {} })) || performance.now() < this.next) return null;
    const { orbitSpec, ...spec } = body, planet = new Planet({ ...spec, orbit: orbitSpec ?? body.orbit, posUniv: new Vector3(), tuning, deferRoots: true });
    this.next = performance.now() + APART; this.made.set(key, planet);
    if (this.made.size > KEPT) { const [old] = this.made.keys(); this.made.get(old).dispose?.(); this.made.delete(old); }
    return planet;
  }

  close() { for (const planet of this.made.values()) planet.dispose?.(); this.made.clear(); }
}
