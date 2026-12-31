// What a traveller may have sent down to go about with: the rover, a board for the snow, and
// whatever comes after them. Each is a line on the wrist's gear card, and whichever is ridden
// has the keys, the eye and the words to itself. One more is one more `add`, in main.js:
// the rest of the game asks here whether anything is ridden, and not which.
import { pad } from '../pad-state.js';

export class Outings {
  constructor() { this.all = []; }

  /**
   * craft: { aboard, carry(dt, keys, minded), use(), view(), hint(t), prompt(t) } and, where it has them, { picking,
   * fov, stirring, planet, spot(planet), keepOut(walk), stretch(delta), usual(), zoom, farewell(), stow(), clearForShip(planet, local, turn, ship) }.
   * about(t, near): what the wrist says of it: { label, note, can }; call(): asked for there, false where it stays open.
   * keys: the table of pad-bindings.js that a controller has while it is ridden.
   */
  add(id, craft, { about, call, keys = null }) { this.all.push({ id, craft, about, call, keys }); return craft; }

  get riding() { return this.all.find(({ craft }) => craft.aboard)?.craft ?? null; }
  get aboard() { return !!this.riding; }
  get picking() { return this.#some('picking'); }
  get stirring() { return this.#some('stirring'); }
  get fov() { return this.riding?.fov ?? 0; }
  #some(what) { return this.all.some(({ craft }) => craft[what]); }
  #each(what, ...with_) { for (const { craft } of this.all) craft[what]?.(...with_); }

  /** In the walker's place; false where they walk. minded: somebody is at the keys. */
  carry(dt, keys, minded = true) {
    const { riding } = this; if (riding) return riding.carry(dt, keys, minded);
    for (const { craft } of this.all) if (craft.carry(dt, keys, minded)) return true; return false;
  }
  use() { const { riding } = this; if (riding) return riding.use(); return this.all.some(({ craft }) => craft.use()); }
  view() { return this.riding?.view() ?? false; }
  /** null: nothing to say. */
  hint(t) { const { riding } = this; if (riding) return riding.hint(t); for (const { craft } of this.all) { const words = craft.hint(t); if (words !== null) return words; } return null; }
  prompt(t) { const { riding } = this; if (riding) return riding.prompt(t); for (const { craft } of this.all) { const words = craft.prompt(t); if (words) return words; } return ''; }

  keepOut(walk) { this.#each('keepOut', walk); }
  farewell() { this.#each('farewell'); }
  clearForShip(...place) { return this.all.every(({ craft }) => craft.clearForShip?.(...place) ?? true); }
  /** Whatever is on a world that is no longer there goes back up. */
  leave(gone) { for (const { craft } of this.all) if (craft.planet && gone(craft.planet)) craft.stow(); }

  /** The keys of a controller go with what is ridden, or else with what is in the hands. */
  tell(held = null) { pad.riding = this.all.find(({ craft }) => craft.aboard)?.keys ?? held; }

  /** For the wrist: [{ id, label, note, can, dir }]; dir where it stands on that world. full: with whether it can be had here, which takes a look about. */
  gear(planet, t, full) {
    return this.all.map(({ id, craft, about }) => { const at = planet && craft.spot?.(planet); return { id, ...about(t, full), dir: at ? at.clone().normalize() : null }; });
  }
  call(id) { return this.all.find((one) => one.id === id)?.call(); }
}
