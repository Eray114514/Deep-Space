// What Farshore remembers of its reader between visits: the name on the departure sheet, how
// long they have been about, what they have read and said, and every job they have taken.
import { saves } from '../saves.js';

const KEY = 'deepspace.farshore.v1';

export class Record {
  constructor(store = saves) {
    this.store = store; this.reload();
  }
  reload() {
    Object.assign(this, { name: '', signed: null, hours: 0, read: {}, said: {}, jobs: {}, born: {}, mine: [], rounds: {}, seen: 0, track: null, plan: null, wall: null, look: {}, chance: null, chances: 0, runs: null, coats: [], out: 0 });
    try { const kept = JSON.parse(this.store?.getItem(KEY)); if (kept && typeof kept.hours === 'number') for (const k of Object.keys(this)) if (k !== 'store' && kept[k] !== undefined) this[k] = kept[k]; } catch { /* begun anew */ }
  }
  save() { const { store, ...kept } = this; try { store?.setItem(KEY, JSON.stringify(kept)); } catch { /* private mode */ } }
}
