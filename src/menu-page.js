// A whole page of the menu that is none of the settings: the games that are kept, the cloud save, what is
// new. It lies over the title menu, or over the page it was opened from, takes the keys while it is open, and
// gives what it was opened from the focus back.
import { focusEl, initialFocus } from './gamepad.js';
import { decorateStaticKeys } from './key-glyphs.js';
import { closePanel, openPanel } from './panel-motion.js';
import { onLanguageChange, t } from './i18n/index.js';

export const el = (tag, name = '', text = null) => { const e = document.createElement(tag); if (name) e.className = name; if (text != null) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
export const cue = (name) => window.dispatchEvent(new CustomEvent('ui-sound', { detail: name }));

const pages = [];       // the open ones, the one on top last

export class MenuPage {
  constructor({ id, title, label }) {
    this.title = title; this.isOpen = false;
    const root = this.root = el('section', `menu-page ${id} hidden`), shell = el('div', 'menu-page-shell'), head = el('header'), names = el('div'), foot = el('footer'), back = el('button'); root.id = id;
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', `${id}-title`);
    this.heading = el('h2'); this.heading.id = `${id}-title`; names.append(el('small', '', `DEEP SPACE \u00a0 / \u00a0 ${label}`), this.heading); this.side = el('div', 'menu-page-side'); head.append(names, this.side);
    this.body = el('div', 'menu-page-body'); this.backWord = el('span'); back.append(el('kbd', '', 'Esc'), this.backWord); back.addEventListener('click', () => { cue('ui_click'); this.close(); }); this.note = el('span', 'menu-page-note'); this.note.setAttribute('role', 'status'); foot.append(back, this.note);
    shell.append(head, this.body, foot); root.append(shell); document.body.append(root); decorateStaticKeys();
    onLanguageChange(() => { if (this.isOpen) this.draw(); });
    window.addEventListener('keydown', (e) => { if (pages.at(-1) === this) this.#key(e); }, true);
  }
  fill() { /* what is on the page: this.body, this.side */ }
  draw() { this.heading.textContent = t(this.title); this.backWord.textContent = t('menu.back'); this.fill(); decorateStaticKeys(); }
  open() {
    if (this.isOpen) return; this.isOpen = true; pages.at(-1)?.root.classList.add('is-under'); pages.push(this); this.from = document.activeElement; document.body.classList.add('menu-page-open'); this.draw(); openPanel(this.root, { kind: 'page' }); this.body.scrollTop = 0;
    queueMicrotask(() => focusEl(this.first?.() ?? initialFocus(this.root)));
  }
  close() {
    if (!this.isOpen) return; this.isOpen = false; pages.splice(pages.indexOf(this), 1); pages.at(-1)?.root.classList.remove('is-under'); document.body.classList.toggle('menu-page-open', pages.length > 0); closePanel(this.root, { kind: 'page', done: () => this.body.replaceChildren() }); this.closed?.();
    if (this.from?.isConnected) this.from.focus({ preventScroll: true });
  }
  #key(e) {
    e.stopImmediatePropagation(); const writing = e.target instanceof HTMLInputElement;
    if (e.key === 'Escape') { e.preventDefault(); if (!e.repeat) { cue('ui_click'); this.close(); } return; }
    if (e.key === 'Tab') { e.preventDefault(); const list = [...this.root.querySelectorAll('button, input, a')].filter((one) => !one.disabled && one.offsetParent), at = list.indexOf(document.activeElement); focusEl(list[(at + (e.shiftKey ? -1 : 1) + list.length) % list.length]); return; }
    if (this.key?.(e, writing)) e.preventDefault();
  }
}
