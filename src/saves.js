// The games kept side by side in this browser, and the one that is being played. Whoever writes something down
// for the player does it through `saves` and need not know that there are others. What belongs to the computer
// (settings, which hints have been seen) is not in here.
const KEY = 'deepspace.slots.v1';
export const SLOTS = [1, 2, 3];
// (the first is where the only one used to be)
const named = (key, slot) => (slot === 1 ? key : `${key}#${slot}`);

export class Saves {
  constructor(disk = globalThis.localStorage) {
    this.disk = disk; let last = 1; try { last = Number(disk?.getItem(KEY)) || 1; } catch { /* private mode */ } this.active = SLOTS.includes(last) ? last : 1;
  }
  /** once: the next visit begins with the one of before. */
  use(slot, { once = false } = {}) { this.active = slot; if (!once) try { this.disk?.setItem(KEY, String(slot)); } catch { /* private mode */ } }
  /** One of them, whichever is being played: reads and writes as localStorage does. */
  of(slot) { return { getItem: (key) => this.disk?.getItem(named(key, slot)) ?? null, setItem: (key, value) => this.disk?.setItem(named(key, slot), value), removeItem: (key) => this.disk?.removeItem(named(key, slot)) }; }
  getItem(key) { return this.disk?.getItem(named(key, this.active)) ?? null; }
  setItem(key, value) { this.disk?.setItem(named(key, this.active), value); }
  removeItem(key) { this.disk?.removeItem(named(key, this.active)); }
}

/** One for the whole game. */
export const saves = new Saves();
