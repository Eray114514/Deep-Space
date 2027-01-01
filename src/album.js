// The album: everything that has been photographed, and the survey it makes up. Two leaves
// of one book, opened from the wrist or from the pause menu. The photographs lie as they
// were taken, newest first, world by world; the survey has a page to a world, and each of
// its frames is filled by a picture the player took. Nothing is downloaded unless asked.
// `g` is what the game shows of itself (main.js).
import { SUBJECTS } from './survey/subjects.js';
import { fills } from './survey/sheet.js';
import { saveAs, thumbOf } from './survey/film.js';
import { subjectName, subjectText } from './survey/surveyor.js';
import { focusEl, initialFocus, spatialTarget } from './gamepad.js';
import { clock } from './hud-readings.js';
import { decorateStaticKeys } from './key-glyphs.js';
import { glaze, slab } from './liquid-glass.js';
import { closePanel, openPanel, turnPage } from './panel-motion.js';
import { lang, onLanguageChange, t } from './i18n/index.js';
import { localName } from './i18n/names.js';

const el = (tag, name = '', text = null) => { const e = document.createElement(tag); if (name) e.className = name; if (text != null) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
const key = (name) => el('kbd', '', name);
// A few prints in a pile
const SIGN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="is-pale" d="M2.600 16.200V4h15.800v2.600H5.600v9.600zM5.600 6.600h15.800v13.800H5.600z"/><path d="M4 15.600H2.600V4h15.800v1.400M5.600 6.600h15.800v13.800H5.600z"/><path class="is-full" d="M5.600 18.200 10.400 12l3.300 3.900 2.300-2.500 5.400 5.600v1.400H5.600zM18.700 9.800a1.500 1.500 0 1 1-3 0 1.500 1.500 0 0 1 3 0z"/></svg>';
const cue = (name) => window.dispatchEvent(new CustomEvent('ui-sound', { detail: name }));
const TICK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8.6 6.3 12.2 13.4 4.2"/></svg>';

export class Album {
  /** g: { closed(byEscape, then: what is opened in its place), canPost(), posted(id), post(photo), canGo(key, line), go(key, line): sets out for a place of that kind } */
  constructor(g, { surveyor }) {
    this.g = g; this.surveyor = surveyor; this.isOpen = false; this.tab = 'photos'; this.urls = new Map(); this.roll = [];
    const root = this.root = el('section', 'album device hidden'), shell = el('div', 'album-shell device-shell'); root.id = 'album'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'album-title');
    this.slab = slab(); root.append(shell); document.body.append(root); this.shell = shell; this.#frame();
    onLanguageChange(() => { this.#frame(); if (this.isOpen) this.#fill(); });
    window.addEventListener('keydown', (e) => { if (this.isOpen && this.#key(e) !== false) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    window.addEventListener('keyup', (e) => { if (this.isOpen) e.stopImmediatePropagation(); }, true);
  }

  async open(tab = this.tab) {
    if (this.isOpen) return;
    this.isOpen = true; this.tab = tab; this.world = null; this.#clear(); this.#fill(); this.body.replaceChildren(); openPanel(this.root, { kind: 'device' }); document.body.classList.add('album-open');
    await this.#read(); if (this.isOpen) { this.#fill(); this.#turned(); focusEl(initialFocus(this.body)); }
  }

  close(byEscape = false, then = null) {
    if (!this.isOpen) return;
    this.isOpen = false; this.shown = null; document.body.classList.remove('album-open'); closePanel(this.root, { kind: 'device', done: () => this.#clear() });
    cue('ui_click'); this.g.closed(byEscape, then);
  }
  // (what was on it is still seen while it folds up)
  #clear() {
    this.view?.remove(); this.view = this.shown = this.from = null; this.body.inert = false; this.body.replaceChildren();
    for (const url of this.urls.values()) URL.revokeObjectURL(url); this.urls.clear(); this.roll = [];
  }

  async #read() { this.roll = await this.surveyor.film.list().catch(() => []); }

  // ---- the frame of it --------------------------------------------------------------------

  #frame() {
    const head = el('header', 'device-head'), name = el('div', 'device-app'), title = el('h2', '', t('album.title')); title.id = 'album-title'; name.innerHTML = SIGN; name.append(title);
    const standing = el('div', 'album-standing'); this.standing = el('strong'); standing.append(el('small', '', t('album.standing')), this.standing);
    const tabs = el('nav', 'device-tabs'), row = el('div'); this.tabs = {}; tabs.append(key('Q'), row, key('E')); head.append(name, tabs, standing);
    for (const id of ['photos', 'survey']) { const b = this.tabs[id] = el('button'); b.append(el('span', '', t('album.' + id)), el('b')); b.addEventListener('click', () => { cue('ui_click'); this.#turn(id); }); row.append(b); }
    this.note = el('span', 'album-tip');
    this.body = el('div', 'album-body'); const foot = el('footer', 'album-foot device-foot'), back = el('button'); back.append(key('Esc'), t('menu.back')); back.addEventListener('click', () => (this.shown ? this.shut() : this.close()));
    this.foot = el('span', 'album-tip'); foot.append(back, this.note, this.foot); this.shell.replaceChildren(...this.slab, head, this.body, foot); decorateStaticKeys(this.shell);
  }

  #turn(tab) { if (this.shown) this.shut(); if (tab === this.tab) return; this.tab = tab; this.#fill(); this.#turned(tab === 'survey' ? 1 : -1); focusEl(initialFocus(this.body)); }
  #turned(by = 0) { turnPage(this.body, { of: '.album-worlds > *', by }); this.#leafed(by); }
  #leafed(by = 0) { turnPage(this.body, { of: '.album-empty, .album-roll > h3, .album-photo, .album-page > :is(header, h4), .album-slot', by }); }

  #fill() {
    const { survey } = this.surveyor, pages = this.#pages();
    this.standing.textContent = survey.standing; this.tabs.photos.lastChild.textContent = this.roll.length || ''; this.tabs.survey.lastChild.textContent = pages.length || '';
    for (const [id, b] of Object.entries(this.tabs)) b.setAttribute('aria-pressed', String(id === this.tab));
    this.body.dataset.tab = this.tab; this.body.scrollTop = 0; this.foot.textContent = '';
    this.body.replaceChildren(...(this.tab === 'photos' ? this.#photos() : this.#survey(pages)));
  }

  #key(e) {
    const { code } = e, view = this.shown;
    if (code === 'Escape') { if (!e.repeat) { if (view) this.shut(); else this.close(true); } return true; }
    if (code === 'KeyQ' || code === 'KeyE') { if (view) this.#step(code === 'KeyE' ? 1 : -1); else if (!e.repeat) { cue('ui_click'); this.#turn(this.tab === 'photos' ? 'survey' : 'photos'); } return true; }
    if (view && (code === 'ArrowLeft' || code === 'ArrowRight')) { this.#step(code === 'ArrowRight' ? 1 : -1); return true; }
    if (view && !e.repeat && code === 'KeyF') { this.#save(); return true; }
    if (view && !e.repeat && code === 'KeyR') { this.#post(); return true; }
    if (view && !e.repeat && (code === 'Delete' || code === 'Backspace')) { this.#drop(); return true; }
    if (e.repeat && /Enter$|^Space$/.test(code)) return true;
    if (code.startsWith('Arrow')) {
      const scope = view ? this.view : this.shell, from = document.activeElement, next = scope.contains(from) ? spatialTarget(from, code.slice(5).toLowerCase(), scope) : initialFocus(this.body);
      if (next) { focusEl(next); cue('ui_hover'); } return true;
    }
    return code === 'Tab' || code === 'Enter' || code === 'Space' || code === 'NumpadEnter' ? (e.stopImmediatePropagation(), false) : true;
  }

  // ---- photographs ------------------------------------------------------------------------

  /** The small picture of a record. One kept before there were any is made now. */
  async #thumb(photo) {
    const { film } = this.surveyor; let { thumb } = photo;
    if (!thumb) {
      const whole = await film.original(photo.id).catch(() => null); if (!whole) return null;
      const map = await createImageBitmap(whole); thumb = photo.thumb = await thumbOf(map, map.width, map.height); map.close();
    }
    if (!this.isOpen) return null;
    let url = this.urls.get(photo.id); if (!url) this.urls.set(photo.id, url = URL.createObjectURL(thumb)); return url;
  }
  #hang(img, photo) { img.alt = ''; img.decoding = 'async'; this.#thumb(photo).then((url) => { if (url) img.src = url; }, () => {}); return img; }

  #photos() {
    if (!this.roll.length) return [this.#empty('album.none')];
    const groups = new Map(); for (const photo of this.roll) { const of = photo.key ?? photo.world ?? ''; if (!groups.has(of)) groups.set(of, []); groups.get(of).push(photo); }
    return [...groups.values()].map((list) => {
      const part = el('section', 'album-roll'), name = el('h3', '', localName(list[0].world) || t('album.elsewhere')); name.append(el('span', '', String(list.length)));
      const sheet = el('div', 'album-sheet');
      for (const photo of list) {
        const b = el('button', 'album-photo'), names = (photo.things ?? []).map(({ kind }) => subjectName(kind)).join('  ·  ');
        b.append(this.#hang(el('img'), photo), el('span', '', names || photo.place || (photo.hours == null ? '' : clock(photo.hours)))); b.addEventListener('click', () => { cue('ui_click'); this.look(photo, this.roll); }); sheet.append(b);
      }
      part.append(name, sheet); return part;
    });
  }

  #empty(what, how) { const e = el('div', 'album-empty'); e.append(el('strong', '', t(what))); if (how) e.append(el('p', '', t(how))); return e; }

  // ---- one of them ------------------------------------------------------------------------

  /** One picture by itself; `among` what is on either side of it. */
  async look(photo, among = this.roll) {
    const last = this.shown && among.indexOf(this.shown), by = last == null || last < 0 ? 0 : Math.sign(among.indexOf(photo) - last);
    this.from ??= document.activeElement; this.shown = photo; this.among = among; this.sure = 0; const old = by ? this.view?.querySelector('figure > img:last-of-type') : null; this.view?.remove();
    const view = this.view = el('div', 'album-view'), stage = el('figure'), img = el('img'), side = el('aside'), at = among.indexOf(photo);
    img.alt = ''; img.decoding = 'sync'; this.#hang(img, photo); if (old) stage.append(old); stage.append(img);
    for (const [by, name] of [[-1, 'album-before'], [1, 'album-after']]) if (among[at + by]) { const b = el('button', name); b.setAttribute('aria-label', t(by < 0 ? 'album.before' : 'album.after')); b.addEventListener('click', () => this.#step(by)); b.classList.add('device-glass'); stage.append(glaze(b, { band: 12, reach: 22 })); }
    const things = el('div', 'album-things'); for (const thing of photo.things ?? []) things.append(el('span', '', subjectText(thing)));
    if (!things.childNodes.length) things.append(el('span', '', localName(photo.world) || t('album.elsewhere')));
    const facts = el('dl'), when = new Date(photo.at ?? NaN);
    for (const [label, value] of [['album.where', [localName(photo.world), photo.place].filter(Boolean).join(' · ')], ['wrist.localTime', photo.hours == null ? '' : clock(photo.hours)],
      ['album.taken', isNaN(when) ? '' : when.toLocaleString(lang(), { dateStyle: 'medium', timeStyle: 'short' })], ['album.size', photo.width ? `${photo.width} × ${photo.height}` : ''], ['album.standing', photo.gained ? `+${photo.gained}` : '']]) if (value) facts.append(el('dt', '', t(label)), el('dd', '', value));
    const save = this.saveButton = el('button', 'album-act device-act is-main'), drop = this.dropButton = el('button', 'album-act device-act'); save.append(el('span', '', t('album.download')), key('F')); drop.append(el('span', '', t('album.delete')), key('Del'));
    const put = this.g.canPost?.() ? el('button', 'album-act device-act') : null; if (put) { put.append(el('span', '', t(this.g.posted(photo.id) ? 'album.posted' : 'album.post')), key('R')); put.disabled = this.g.posted(photo.id); put.addEventListener('click', () => this.#post()); }
    save.addEventListener('click', () => this.#save()); drop.addEventListener('click', () => this.#drop());
    side.append(el('small', '', `${at + 1} / ${among.length}`), things, facts, el('i', 'album-gap'), save, ...(put ? [put] : []), drop); view.append(stage, side); this.shell.append(view); decorateStaticKeys(view); this.body.inert = true; focusEl(save);
    turnPage(view, { of: 'figure > img:last-of-type', by, old }); turnPage(view, { of: 'aside > *', by, each: 10 }); if (!by) turnPage(view, { of: 'figure > button', each: 0 });
    const whole = await this.surveyor.film.original(photo.id).catch(() => null); if (!whole || this.shown !== photo) return;
    const big = new Image(), url = big.src = URL.createObjectURL(whole); try { await big.decode(); } catch { /* the small one stays */ URL.revokeObjectURL(url); return; }
    await Promise.allSettled(img.getAnimations().map((a) => a.finished));   // (it takes the place of the small one when that has come in)
    if (this.shown === photo) { big.alt = ''; img.replaceWith(big); } setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  shut() {
    if (!this.shown) return;
    this.shown = null; this.view.remove(); this.view = null; this.body.inert = false; const { from } = this; this.from = null; focusEl(from?.isConnected ? from : initialFocus(this.body));
    turnPage(this.shell, { of: ':is(.device-head, .album-body, .device-foot) > *', soft: true });
  }
  #step(by) { const next = this.among[this.among.indexOf(this.shown) + by]; if (next) { cue('ui_hover'); this.look(next, this.among); } }

  async #save() {
    const photo = this.shown, blob = await this.surveyor.film.original(photo.id).catch(() => null); if (!blob) return;
    saveAs(blob, photo.fileName || 'deep-space.png'); if (this.shown === photo) this.saveButton.firstChild.textContent = t('camera.saved');
  }

  /** It is put up on Farshore: which lines go with it is asked there. */
  #post() { const photo = this.shown; if (!photo || !this.g.canPost?.() || this.g.posted(photo.id)) return; this.close(false, () => this.g.post(photo)); }

  // (there is no getting it back: it is asked for twice)
  async #drop() {
    const photo = this.shown; if (!this.sure) { this.sure = 1; this.dropButton.classList.add('is-armed'); this.dropButton.firstChild.textContent = t('album.sure'); cue('ui_hover'); return; }
    await this.surveyor.film.remove(photo.id).catch(() => {}); cue('ui_click');
    const at = this.among.indexOf(photo), left = this.among.filter((p) => p !== photo), next = left[Math.min(at, left.length - 1)];
    this.roll = this.roll.filter((p) => p !== photo); this.from = null; this.#fill(); if (next) this.look(next, left); else this.shut();
  }

  // ---- the survey ---------------------------------------------------------------------------

  // The world one is on comes first, whether or not anything on it has been photographed
  #pages() {
    const { surveyor } = this, here = surveyor.page(), kept = surveyor.survey.pages();
    return here ? [{ ...here, here: true }, ...kept.filter(({ key: k }) => k !== here.key)] : kept;
  }

  #survey(pages) {
    if (!pages.length) return [this.#empty('album.noPage', 'album.noPageHow')];
    const { survey } = this.surveyor, page = pages.find(({ key: k }) => k === this.world) ?? pages[0], list = el('nav', 'album-worlds');
    for (const one of pages) {
      const { got, all, done } = survey.page(one.key, one.sheet), b = el('button', one === page ? 'is-selected' : ''), name = el('span', '', localName(one.name)); if (one.here) name.append(el('small', '', t('album.here')));
      b.append(name, el('b', done ? 'is-done' : '', all ? `${got} / ${all}` : '')); b.addEventListener('click', () => { cue('ui_click'); this.world = one.key; const top = list.scrollTop; this.#fill(); const now = this.body.querySelector('.album-worlds'); now.scrollTop = top; this.#leafed(); focusEl(now.querySelector('.is-selected')); }); list.append(b);
    }
    return [list, this.#page(page)];
  }

  #page(page) {
    const { survey } = this.surveyor, { lines, got, all, need, done } = survey.page(page.key, page.sheet), leaf = el('div', 'album-page'), head = el('header');
    const says = !all ? t('album.drawing') : done ? t('album.pageDone') : t('album.pageNeeds', { n: need - got });
    head.append(el('h3', '', localName(page.name)), el('strong', '', all ? `${got} / ${all}` : ''), el('p', '', says)); leaf.append(head);
    const of = this.roll.filter((photo) => photo.key === page.key), pictureOf = (kinds) => of.find(({ things = [] }) => things.some(({ kind }) => kinds.includes(kind)));
    const sheet = el('div', 'album-sheet'); leaf.append(sheet);
    for (const { line, stated, by } of lines) sheet.append(this.#slot(page, line, by, stated, pictureOf(fills(line))));
    const more = survey.beyond(page.key, page.sheet); if (all && more.length) {
      const name = el('h4', '', t('album.beyond')), rest = el('div', 'album-sheet'); for (const kind of more) rest.append(this.#slot(page, kind, kind, true, pictureOf([kind]))); leaf.append(name, rest);
    }
    return leaf;
  }

  // A frame of a page: with a picture in it, or with what is still to go there
  #slot(page, line, by, stated, photo) {
    const b = el('button', 'album-slot'), name = el('span', '', by ? subjectName(by) : stated ? subjectName(line) : t('album.unknown'));
    if (by) {
      b.classList.add('is-got'); if (photo) b.prepend(this.#hang(el('img'), photo)); const tick = el('i'); tick.innerHTML = TICK; b.append(name, tick);
      if (photo) b.addEventListener('click', () => { cue('ui_click'); const list = this.roll.filter((p) => p.key === page.key); this.look(photo, list); }); else b.disabled = true;
      return b;
    }
    b.append(name); if (!stated) { b.classList.add('is-unknown'); b.disabled = true; return b; }
    b.append(el('b', '', t('camera.gain', { n: SUBJECTS[fills(line)[0]].worth })));
    // One that is on the map of this world can be set out for from here.
    if (page.here && this.g.canGo?.(page.key, line)) { b.append(el('small', '', t('wrist.setGoal'))); b.addEventListener('click', () => { this.close(); this.g.go(page.key, line); }); } else b.disabled = true;
    return b;
  }
}
