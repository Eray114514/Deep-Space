// What somebody writes to the traveller, as it comes in: who, and the words, by the hand that
// wears the wrist. Two or three stay a while and go. There is nothing on it to press.
import { personOf } from './forum.js';
import { face } from './forum-view.js';
import { glaze } from '../liquid-glass.js';
import { isChinese } from '../i18n/index.js';

const STAYS = 7.5, MOST = 3;
const el = (tag, name, text) => { const e = document.createElement(tag); if (name) e.className = name; if (text) e.textContent = text; return e; };

export class Notes {
  constructor() { this.root = el('div'); this.root.id = 'shore-notes'; this.root.setAttribute('role', 'log'); document.body.append(this.root); this.list = []; }
  push({ by, text }) {
    const who = personOf(by, isChinese() ? 0 : 1), last = this.list.at(-1), same = last?.by === by && last.left > .4, e = el('div', 'sn-note' + (same ? ' is-more' : '')), words = glaze(el('span', 'device-glass'), { band: 14, reach: 42, split: .12 }); if (!same) words.append(el('strong', '', who.name)); words.append(el('p', '', text.length > 64 ? text.slice(0, 62) + '…' : text)); e.append(face(by), words); this.root.append(e);
    this.list.push({ by, e, left: STAYS + text.length * .05 }); for (const one of this.list) one.left = Math.max(one.left, STAYS * .6); while (this.list.length > MOST) this.#drop(this.list.shift());
  }
  #drop({ e }) { e.classList.add('is-going'); setTimeout(() => e.remove(), 420); }
  /** dt: seconds; hush: something else is being looked at. */
  update(dt, hush) { this.root.classList.toggle('is-hushed', !!hush); this.list = this.list.filter((one) => { one.left -= hush ? dt * 6 : dt; if (one.left > 0) return true; this.#drop(one); return false; }); }
}
