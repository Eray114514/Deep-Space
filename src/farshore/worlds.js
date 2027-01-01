// The stars and worlds of the galaxy as Farshore speaks of them: what they are called, how
// far they are, and what is known of each that somebody could want something of.
import { generateSystemSpec } from '../astronomy.js';

const LIGHT_YEARS = 5.2, KEEP = 40;      // light years to a cell of the star map; systems remembered
const RAINS = ['lush', 'ocean', 'exotic', 'toxic', 'swamp', 'jungle'];

/** What a board needs to know of the worlds of a system. marks(body): what is on the map of it; touched(body); near: the one we are at. */
export function boardOf(star, spec, { marks = () => null, touched = () => false, near = null } = {}) {
  return { star: star.id, starName: spec.name, worlds: [...spec.bodies].filter(({ type }) => type !== 'blackHole').map((b) => ({
    body: b.bodyId, name: b.name, type: b.type, giant: !b.landable, landable: !!b.landable, air: (b.atmosphere?.pressureBar ?? 0) > .05, wet: RAINS.includes(b.type), rings: !!b.ringSystem?.present, moon: !!b.isMoon, locked: !!b.tidallyLocked,
    marks: marks(b.bodyId), touched: touched(b.bodyId), near: b.bodyId === near })) };
}

export class Worlds {
  /** g: { seed, star(id), nearest(cells, n), here(): the star one is at } */
  constructor(g) { this.g = g; this.specs = new Map(); }

  spec(id) {
    let spec = this.specs.get(id); if (spec) return spec;
    const star = this.g.star(id); if (!star) return null;
    spec = generateSystemSpec(this.g.seed, star); if (this.specs.size > KEEP) this.specs.delete(this.specs.keys().next().value); this.specs.set(id, spec); return spec;
  }
  body(id, bodyId) { return [...this.spec(id)?.bodies ?? []].find((b) => b.bodyId === bodyId) ?? null; }
  lightYears(id) { const a = this.g.here()?.positionCells, b = this.g.star(id)?.positionCells; return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * LIGHT_YEARS : 0; }
  /** The stars about, as boards: only what can be known from afar. */
  around(n = 4) {
    const here = this.g.here(); if (this.about?.id === here?.id) return this.about.list;
    const list = here ? this.g.nearest(here.positionCells, n + 1).filter(({ id }) => id !== here.id).slice(0, n).map((star) => boardOf(star, this.spec(star.id))) : [];
    this.about = { id: here?.id, list }; return list;
  }
}
