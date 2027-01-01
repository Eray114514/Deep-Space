// What somebody writes to the traveller, as it comes in: who, and the words, by the hand that
// wears the wrist: three dots while it is being written, and then what it says. Two or three
// stay a while and go. There is nothing on it to press.
import { personOf } from './forum.js';
import { face } from './forum-view.js';
import { dots, uncover } from './bubbles.js';
import { glaze } from '../liquid-glass.js';
import { isChinese } from '../i18n/index.js';

const STAYS = 7.5, MOST = 3;
const el = (tag, name, text) => { const e = document.createElement(tag); if (name) e.className = name; if (text) e.textContent = text; return e; };

export class Notes {
  constructor() { this.root = el('div'); this.root.id = 'shore-notes'; this.root.setAttribute('role', 'log'); document.body.append(this.root); this.list = []; this.coming = []; this.writing = null; }
/** told: called when the words are there to be read. */
  push({ by, text }, told = null) { this.coming.push({ by, text: text.length > 64 ? text.slice(0, 62) + '…' : text, told }); }
  #write({ by, text, told }) {
    const last = this.list.at(-1), same = last?.by === by && last.left > .4, e = el('div', 'sn-note' + (same ? ' is-more' : '')), words = dots(el('span', 'device-glass is-typing')); e.append(face(by), words); this.root.append(e); this.list.push({ by, e, left: 1e3 });
    for (const one of this.list) one.left = Math.max(one.left, STAYS * .6); while (this.list.length > MOST) this.#drop(this.list.shift()); this.writing = { e, words, by, text, told, same, left: Math.min(1.9, .75 + text.length * .024) };
  }
  #say({ e, words, by, text, told, same }) {
    const was = { width: words.offsetWidth, height: words.offsetHeight }; this.writing = null; this.rest = .45; this.list.at(-1).left = STAYS + text.length * .05; words.classList.remove('is-typing'); words.replaceChildren(...(same ? [] : [el('strong', '', personOf(by, isChinese() ? 0 : 1).name)]), el('p', '', text));
    glaze(words, { band: 14, reach: 42, split: .12 }); uncover(words, was, [...this.root.children].filter((one) => one !== e)); told?.();
  }
    #drop({ e }) { e.classList.add('is-going'); setTimeout(() => e.remove(), 420); }
  /** dt: seconds; hush: something else is being looked at. */
  update(dt, hush) {
    this.root.classList.toggle('is-hushed', !!hush); if (hush) { for (const one of this.coming.splice(0)) one.told?.(); if (this.writing) this.#say(this.writing); }
    if (this.writing) { if ((this.writing.left -= dt) <= 0) this.#say(this.writing); } else if ((this.rest = (this.rest ?? 0) - dt) <= 0 && this.coming.length) this.#write(this.coming.shift());
    this.list = this.list.filter((one) => { one.left -= hush ? dt * 6 : dt; if (one.left > 0) return true; this.#drop(one); return false; });
  }
}
