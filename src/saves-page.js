// The games kept side by side (src/saves.js): what the title menu says of them, the page they are chosen on, with
// the way to the cloud save, and the line under the menu that tells somebody who has been here before that the game begins otherwise now.
import { MenuPage, cue, el } from './menu-page.js';
import { SLOTS } from './saves.js';
import { firstMorning } from './farshore/record.js';
import { focusEl, spatialTarget } from './gamepad.js';
import { onLanguageChange, t } from './i18n/index.js';

const SEEN = 'deepspace.opening.v1';
/** Hours of the sky, as the time somebody has sat here: the sky goes twenty times as fast. */
export const sat = (hours) => { const m = Math.max(1, Math.round(hours * 3)); return m < 60 ? t('saves.minutes', { n: m }) : t(m % 60 ? 'saves.hours' : 'saves.wholeHours', { h: Math.floor(m / 60), m: m % 60 }); };

export class SavesPage extends MenuPage {
  /** g: { saves, about(slot): outline of keys.js, picture(slot): a small one of the last photograph, or null, begin(slot, once): plays it, drop(slot), synced(), cloud: its page }
   *  start: the row that goes on with the one played last, which says whose it is */
  constructor(row, g, start = null) {
    super({ id: 'saves', title: 'saves.title', label: 'SAVES' }); Object.assign(this, { row, g, start, sure: 0, urls: [] });
    row?.addEventListener('click', () => this.open()); onLanguageChange(() => this.tell()); this.tell();
  }
  tell() {
    const { g, row, start } = this, about = g.about(g.saves.active), cloud = g.cloud?.standing() ?? '';
    if (start) {
      const words = start.querySelector('.menu-item-label'); words.textContent = t(words.dataset.i18n = about ? 'saves.go' : 'menu.newGame');
      start.querySelector('small').textContent = about?.name || (SLOTS.some((n) => n !== g.saves.active && g.about(n)) ? t('saves.nth', { n: g.saves.active }) : '');
    }
    if (row) row.querySelector('small').textContent = g.synced() ? cloud : '';
    if (this.cloud) this.cloud.textContent = g.synced() ? cloud : t('saves.cloudWhy');
  }
  open() { this.sure = 0; super.open(); }
  first() { return this.body.querySelector('.is-active .cloud-act') ?? this.body.querySelector('.cloud-act'); }
  closed() { for (const url of this.urls.splice(0)) URL.revokeObjectURL(url); this.cloud = null; this.tell(); }
  key(e) { const dir = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[e.key], from = document.activeElement; if (!dir) return false; const to = this.root.contains(from) ? spatialTarget(from, dir, this.root) : this.first(); if (to) { cue('ui_hover'); focusEl(to); } return true; }

  #act(words, run, quiet = false) { const b = el('button', `cloud-act${quiet ? ' is-quiet' : ''}`, words); b.addEventListener('click', run); return b; }
  #card(slot) {
    const { g } = this, about = g.about(slot), card = el('section', `save${slot === g.saves.active && about ? ' is-active' : ''}${about ? '' : ' is-empty'}`), view = el('div', 'save-view'), words = el('div', 'save-words'), acts = el('div', 'save-acts'); view.append(el('b', '', String(slot)));
    if (about) {
      if (slot === g.saves.active) view.append(el('small', '', t('saves.last')));
      void g.picture(slot).then((blob) => { if (!blob || !this.isOpen || !card.isConnected) return; const url = URL.createObjectURL(blob), img = el('img'); this.urls.push(url); img.alt = ''; img.src = url; view.prepend(img); }, () => {});
      const facts = [about.worlds && t('saves.worlds', { n: about.worlds }), about.standing && t('saves.standing', { n: about.standing }), about.medals && t('saves.medals', { n: about.medals })].filter(Boolean);
      words.append(el('h3', '', about.name || t('saves.nameless')), el('p', '', t('saves.played', { time: sat(about.hours) })), el('p', 'cloud-soft', facts.join(' · ')));
      acts.append(this.#act(t('saves.go'), () => this.#begin(slot)), this.#act(t(this.sure === slot ? 'saves.dropSure' : 'saves.drop'), () => this.#drop(slot), true));
      if (this.sure === slot) { const note = el('p', 'save-sure', t(g.synced() ? 'saves.dropCloud' : 'saves.dropNote')); note.setAttribute('role', 'status'); acts.append(note); }
    } else { words.append(el('h3', '', t('saves.empty'))); acts.append(this.#act(t('saves.begin'), () => this.#begin(slot))); }
    card.append(view, words, acts); return card;
  }
  fill() { this.side.textContent = t('saves.shared'); const grid = el('div', 'save-grid'); grid.append(...SLOTS.map((slot) => this.#card(slot))); this.body.replaceChildren(grid, ...this.#cloud()); this.tell(); }
  #cloud() {
    const { cloud } = this.g; if (!cloud) return []; const line = el('button', 'save-cloud'), words = el('span'); this.cloud = el('small');
    words.append(el('strong', '', t('cloud.title')), this.cloud); line.append(words, el('b', '', t(this.g.synced() ? 'saves.cloudSee' : 'cloud.enter'))); line.addEventListener('click', () => { cue('ui_click'); cloud.open(); }); return [line];
  }
  #begin(slot) { cue('ui_click'); this.close(); this.g.begin(slot); }
  /** Asked twice, as there is no way back. */
  #drop(slot) {
    cue('ui_click'); if (this.sure !== slot) { this.sure = slot; this.draw(); focusEl(this.body.children[0].children[slot - 1].querySelector('.is-quiet')); return; }
    this.sure = 0; this.g.drop(slot); this.draw(); this.tell(); focusEl(this.body.children[0].children[slot - 1].querySelector('.cloud-act'));
  }
}

/** The line under the title menu. It is there until it has been followed or waved away, for who began before. */
export class OpeningHint {
  constructor(box, g, store = globalThis.localStorage) {
    Object.assign(this, { box, g, store }); if (!box) return; const [go, no] = box.querySelectorAll('button'), free = () => SLOTS.find((slot) => !g.about(slot));
    go.addEventListener('click', () => { const slot = free(); cue('ui_click'); if (!slot) { g.full(); return; } this.seen(); g.begin(slot, true); }); no.addEventListener('click', () => { cue('ui_back'); this.seen(); document.getElementById('hero-start-btn')?.focus({ preventScroll: true }); });
    // (a game from before there was any opening goes on with it by itself: nothing to be told of)
    const about = g.about(g.saves.active); let seen = true; try { seen = store?.getItem(SEEN) != null; } catch { /* private mode */ } box.hidden = seen || !about || firstMorning(about); if (!seen && box.hidden) this.seen();
  }
  /** (also by who has just been through it) */
  seen() { try { this.store?.setItem(SEEN, '1'); } catch { /* private mode */ } if (this.box) this.box.hidden = true; }
}
