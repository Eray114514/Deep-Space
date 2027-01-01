// The page Farshore is read on: at the desk in the ship, at the dispatch desk in port, or
// thrown up by the wrist. Talk, what is written to oneself alone, work, and what one has taken
// on are four leaves of it, each a list on the left and what is chosen on the right. The world goes on behind it.
// Where one stands is given its name here as well.
import { PEOPLE } from './people.js';
import { TAGS } from './threads.js';
import { MOTTOS, personOf } from './forum.js';
import { focusEl, initialFocus, spatialTarget } from '../gamepad.js';
import { decorateStaticKeys } from '../key-glyphs.js';
import { glaze, slab } from '../liquid-glass.js';
import { isChinese, onLanguageChange, t } from '../i18n/index.js';
import { localName } from '../i18n/names.js';
import { subjectName } from '../survey/surveyor.js';

const el = (tag, name = '', text = null) => { const e = document.createElement(tag); if (name) e.className = name; if (text != null) e.textContent = text; if (tag === 'button') e.type = 'button'; return e; };
const key = (name) => el('kbd', '', name);
const cue = (name) => window.dispatchEvent(new CustomEvent('ui-sound', { detail: name }));
const i = () => (isChinese() ? 0 : 1);
const TICK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8.6 6.3 12.2 13.4 4.2"/></svg>';
export const LEAVES = ['talk', 'dm', 'work', 'mine'];
const draw = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
// The lamp on the other shore; and off it goes
const SIGNS = {
  app: 'M2.400 19.600C5.400 17.400 8.200 21.200 11.600 19.400S18 21 21.600 19M3 14.200h18M14.400 14.200l1-6.800h2.200l1 6.800M16.500 7.400v-2M13.400 5.200 9.600 3.600M13.200 7.400 5.400 8.800M19.600 5.200l1.800-.8', send: 'M5 12h13.500M12.500 5.500 19 12l-6.500 6.500',
};
export const NAMES = [['山雀', '北边', '不着急', '小满', '远水', '第七码头', '阿树'], ['Wren', 'Northward', 'No Hurry', 'Juniper', 'Farwater', 'Pier Seven', 'Ash']];
// Whoever brought the copy that is being read. A new one is in every hour and a half or so.
const SHIPS = [['货船十一月号', 'the freighter November'], ['镇海的一艘拖船', 'a tug from Zhenhai'], ['老地方号', 'the Usual Place'], ['一艘没报名字的船', 'a ship that gave no name'], ['邮船晚安号', 'the mail boat Good Night'], ['慢车号', 'the Stopping Train'], ['踏勘处的补给船', 'the Survey Office tender']];
const COPY = 1.6;
const PLACES = [['背风坡', '晾帆布的地方', '第一天', '还会回来', '慢坡', '听得见水'], ['Leeside', 'Day One', 'Coming Back', 'Slow Hill', 'Within Earshot', 'The Long Way Round']];

/** 12 minutes ago, as a number of hours. */
export function agoText(hours) {
  if (hours < .05) return t('farshore.now'); if (hours < 1) return t('farshore.minutes', { n: Math.max(3, Math.round(hours * 60)) });
  return hours < 24 ? t('farshore.hours', { n: Math.round(hours) }) : t('farshore.days', { n: Math.round(hours / 24) });
}
/** What a job wants, a line for each: "拍到 瀑布". */
export function wantText(want, job) {
  if (want.ask) return want.ask[i()];
  if (want.land) return t('farshore.want.land'); if (want.name) return t('farshore.want.name');
  if (want.race) return want.race > 5 ? t('farshore.want.race') : t('farshore.want.podium', { n: want.race });
  if (want.shot && !want.shot.length) return t('farshore.want.any');
  const what = want.shot.includes('storm') && want.shot.length > 1 ? subjectName('rain') : want.shot.map(subjectName).join(isChinese() ? '或' : ' or ');
  return t(want.under ? 'farshore.want.shotLow' : 'farshore.want.shot', { what: isChinese() ? what : what.toLowerCase() });
}
export const lacksText = (lacks) => t('farshore.lacks.' + lacks);

// The first line of it that says anything: a letter opens with who is writing and on what day
const gist = (text) => { const lines = text.split('\n').filter(Boolean); return lines[lines.length > 2 ? 1 : 0]; };

export function face(id, name = '') {
  const who = PEOPLE[id], e = el('i', 'fs-face'); e.setAttribute('aria-hidden', 'true');
  if (who) { e.style.setProperty('--tint', who.tint); e.innerHTML = draw(who.mark); } else { e.classList.add('is-me'); e.textContent = [...name][0] ?? ''; }
  return e;
}

export class ForumView {
  /**
   * g: { closed(byEscape), signed(name): the reader is called something else, standing(), film, file(): something else to be seen from here, { label, run },
   *      place(at): where that is, { text, away } , canGo(at) -> bool, go(at): sets out for it, bound(): where one is bound, or '' }
   */
  constructor(g, { forum }) {
    this.g = g; this.forum = forum; this.isOpen = false; this.leaf = 'talk'; this.urls = new Map(); this.roll = []; this.at = {}; this.down = new Set();
    const root = this.root = el('section', 'farshore device hidden'); root.id = 'farshore'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'fs-title');
    this.shell = el('div', 'fs-shell device-shell'); this.slab = slab(); root.append(this.shell); document.body.append(root);
    onLanguageChange(() => { if (this.isOpen) { this.sheet ? this.#naming() : this.#frame(); } });
    window.addEventListener('keydown', (e) => { if (this.isOpen && this.#key(e) !== false) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    window.addEventListener('keyup', (e) => { this.down.delete(e.code); if (this.isOpen) e.stopImmediatePropagation(); }, true);
    forum.onNews(() => { if (this.isOpen && !this.sheet) this.#list(); });
  }

  /** Now and then while it is open: what has come in meanwhile turns up. */
  pulse() {
    if (!this.isOpen || this.sheet || this.leaf !== 'dm' || !this.at.dm || this.field?.value) return; const { items, typing } = this.forum.chat(this.at.dm, { read: false });
    if (this.shown === items.length + (typing ? .5 : 0)) return; const own = this.page.contains(document.activeElement); this.#list(); this.#read(); if (own) focusEl(this.says?.[0] ?? this.list.querySelector('.is-selected'));
  }

  #show() { if (this.isOpen) return; this.isOpen = true; this.root.classList.remove('hidden'); document.body.classList.add('farshore-open'); cue('ui_click'); }

  /** leaf: 'talk' | 'dm' | 'work' | 'mine'; id: what to have open on it, a person for 'dm'. */
  async open(leaf = this.leaf, id = null) {
    this.#show(); this.sheet = false; this.leaf = leaf; this.shownOf = null; if (id) this.at[leaf] = id; this.#frame();
    this.roll = await this.g.film.list().catch(() => []); if (this.isOpen && !this.sheet && this.roll.length) this.#read();
  }

  /** then: what is opened in its place. */
  close(byEscape = false, then = null) {
    if (!this.isOpen) return;
    this.isOpen = false; this.root.classList.add('hidden'); document.body.classList.remove('farshore-open'); this.shell.replaceChildren(); this.sheet = false; this.ask = this.field = null;
    for (const url of this.urls.values()) URL.revokeObjectURL(url); this.urls.clear(); this.roll = []; cue('ui_click'); this.g.closed(byEscape, then);
  }

  /** Something that bears on the page has changed elsewhere. */
  redraw() { if (!this.isOpen || this.sheet) return; const own = this.page.contains(document.activeElement); this.#list(); this.#read(); if (own) focusEl(this.act ?? this.list.querySelector('.is-selected')); }

  /** ask: { was, where, named(name) }: a place is given a name. */
  openName(ask) { this.#show(); this.sheet = true; this.ask = ask; this.#naming(); this.#late(); }
  // The key that brought up the sheet is not the first letter on it
  // (nor, held on to, the ones after: #key lets only those repeat that were pressed on it)
  #late() { const { field } = this; field.readOnly = true; setTimeout(() => { this.down.clear(); field.readOnly = false; }, 120); }

  // ---- the name of a place -------------------------------------------------------------------
  #naming() {
    const { ask } = this, form = el('div', 'fs-sheet'), head = el('header'), title = el('h2', '', t('wrist.name')); title.id = 'fs-title'; head.append(el('small', '', ask.where), title);
    const sign = el('label', 'fs-sign'), field = this.field = el('input'); field.maxLength = 20; field.autocomplete = 'off'; field.spellcheck = false; field.setAttribute('aria-label', t('wrist.nameIs')); field.value = ask.was; sign.append(field);
    // (whoever has no keys under the hand picks one)
    const some = el('div', 'fs-some'); for (const word of PLACES[i()]) { const b = el('button', 'fs-act device-act', word); b.addEventListener('click', () => { field.value = word; cue('ui_hover'); }); some.append(b); }
    const go = el('button', 'fs-act device-act is-main'), later = el('button', 'fs-act device-act is-quiet'); go.append(el('span', '', t('wrist.nameKeep')), key('Enter')); go.addEventListener('click', () => this.#signed()); later.append(el('span', '', t('menu.back')), key('Esc')); later.addEventListener('click', () => this.close(true));
    const acts = el('div', 'fs-acts'); acts.append(go, later); form.append(head, sign, some, acts); this.shell.className = 'fs-shell device-shell is-sheet'; this.shell.replaceChildren(...this.slab, form); decorateStaticKeys(this.shell); field.focus(); field.select();
  }
  #signed() {
    const name = this.field.value.trim(), { ask } = this; if (!name) { this.field.focus(); return; }
    this.close(); ask.named(name);
  }

  // ---- the frame of it --------------------------------------------------------------------------
  #frame() {
    const { forum } = this, head = el('header', 'device-head'), name = el('div', 'device-app'), title = el('h2', '', t('farshore.name')); title.id = 'fs-title'; name.innerHTML = draw(SIGNS.app); name.append(title);
    const copy = Math.floor(forum.hours / COPY), brought = el('p', 'fs-copy', t('farshore.copy', { ship: SHIPS[(copy * 5 + 2) % SHIPS.length][i()], when: agoText(forum.hours - copy * COPY) }));
    const me = el('div', 'fs-me'), who = el('span'); who.append(el('strong', '', forum.name), el('small', '', `${t('album.standing')} ${this.g.standing()}`)); me.append(who, face(null, forum.name));
    const tabs = el('nav', 'device-tabs'), row = el('div'); this.tabs = {}; tabs.append(key('Q'), row, key('E')); head.append(name, tabs, me);
    for (const leaf of LEAVES) { const b = this.tabs[leaf] = el('button'); b.append(el('span', '', t('farshore.' + leaf)), el('b')); b.addEventListener('click', () => { cue('ui_click'); this.#turn(leaf); }); row.append(b); }
    this.list = el('nav', 'fs-list'); this.page = el('article', 'fs-page'); const body = el('div', 'fs-body'); body.append(this.list, this.page);
    const foot = el('footer', 'fs-foot device-foot'), back = el('button'); back.append(key('Esc'), t('menu.back')); back.addEventListener('click', () => this.close()); foot.append(back);
    this.file = null; const file = this.g.file?.(); if (file) { const b = this.file = el('button'); b.append(key('R'), file.label); b.addEventListener('click', () => { cue('ui_click'); file.run(); }); foot.append(b); }
    foot.append(brought);
    this.shell.className = 'fs-shell device-shell'; this.shell.replaceChildren(...this.slab, head, body, foot); decorateStaticKeys(this.shell); this.#list(); this.#read(); focusEl(this.list.querySelector('.is-selected') ?? initialFocus(this.shell));
  }
  #turn(leaf) { if (leaf === this.leaf) return; this.leaf = leaf; this.#list(); this.#read(); this.list.scrollTop = 0; focusEl(this.list.querySelector('.is-selected') ?? this.tabs[leaf]); }

  #rows() {
    const { forum } = this, now = forum.hours;
    if (this.leaf === 'talk') return forum.threads().map((one) => ({ id: one.id, by: one.by, title: one.title, new: !!one.unread, side: one.n ? String(one.n) : '', small: [one.by === 'me' ? forum.name : personOf(one.by, i()).name, TAGS[one.tag][i()], agoText(now - one.last)], photo: one.photo }));
    if (this.leaf === 'dm') return forum.chats().map((one) => ({ id: one.by, by: one.by, title: personOf(one.by, i()).name, new: !!one.unread || one.tell, side: agoText(now - one.last), small: [`${one.lastBy === 'me' ? `${t('farshore.you')}：`.replace('：', i() ? ': ' : '：') : ''}${one.text ? gist(one.text) : t('farshore.aPicture')}`] }));
    const row = (one) => ({ id: one.id, by: one.by, title: one.title, new: one.state === 'seen', state: one.state, side: `+${one.pay}`, small: [personOf(one.by, i()).name, one.star ? this.g.place(one).text : t('farshore.anywhere')] });
    if (this.leaf === 'work') return forum.board().map((one) => ({ ...row(one), group: one.first ? 'first' : one.letter ? 'people' : 'offices' }));
    return forum.mine().map((one) => ({ ...row(one), group: one.state === 'done' ? 'done' : 'now' }));
  }

  #list() {
    const { forum, list } = this, rows = this.rows = this.#rows(), top = list.scrollTop, kept = list.contains(document.activeElement);
    if (!rows.some(({ id }) => id === this.at[this.leaf])) this.at[this.leaf] = rows[0]?.id ?? null;
    for (const [leaf, b] of Object.entries(this.tabs)) b.setAttribute('aria-pressed', String(leaf === this.leaf));
    const { taken } = forum; this.tabs.talk.lastChild.textContent = ''; this.#dots(); this.tabs.mine.lastChild.textContent = taken.length || '';
    list.replaceChildren(); let group = null;
    for (const row of rows) {
      if (row.group && row.group !== group) list.append(el('h3', '', t('farshore.group.' + (group = row.group))));
      const b = el('button', 'fs-row' + (row.id === this.at[this.leaf] ? ' is-selected' : '') + (row.new ? ' is-new' : '') + (row.state === 'taken' ? ' is-taken' : '') + (row.state === 'done' ? ' is-done' : '')), words = el('span'); b.dataset.id = row.id;
      words.append(el('strong', '', row.title), el('small', '', row.small.filter(Boolean).join('  ·  '))); b.append(face(row.by === 'me' ? null : row.by, forum.name), words, el('b', '', row.side));
      b.addEventListener('click', () => { cue('ui_hover'); this.#choose(row.id); }); b.addEventListener('focus', () => { if (row.id !== this.at[this.leaf]) this.#choose(row.id); }); list.append(b);
    }
    if (!rows.length) list.append(el('p', 'fs-none', t('farshore.none.' + this.leaf))); list.scrollTop = top; if (kept) focusEl(list.querySelector('.is-selected'));
  }
  #dots() { this.tabs.talk.classList.toggle('is-new', this.forum.waitingTalk() > 0); this.tabs.dm.classList.toggle('is-new', this.forum.waitingChats() > 0); }
  #choose(id) {
    if (this.at[this.leaf] === id) return; this.at[this.leaf] = id; for (const b of this.list.querySelectorAll('.fs-row')) { const on = b.dataset.id === id; b.classList.toggle('is-selected', on); if (on) b.classList.remove('is-new'); }
    this.#read(); if (this.leaf !== 'dm') this.page.scrollTop = 0;
  }

  // ---- what is chosen --------------------------------------------------------------------------------
  #read() {
    const id = this.at[this.leaf], { page, forum } = this; this.act = null; this.says = this.field = null; page.classList.remove('is-chat'); this.roller = page; page.style.setProperty('--tint', PEOPLE[this.rows.find((row) => row.id === id)?.by]?.tint ?? ''); if (!id) { page.replaceChildren(); return; } this.g.read?.(id);
    const alone = this.leaf === 'dm' ? id : this.leaf === 'mine' && forum.about(id)?.letter?.dm ? forum.about(id).by : null;
    if (alone) { page.classList.add('is-chat'); page.replaceChildren(...this.#chat(alone)); decorateStaticKeys(page); this.#float(); this.roller = page.querySelector('.fs-chat'); this.#toLast(); this.#dots(); this.list.querySelector('.is-selected')?.classList.remove('is-new'); return; }
    const top = page.scrollTop; page.replaceChildren(...(this.leaf === 'talk' || forum.about(id)?.letter && (this.leaf === 'mine' || forum.state(id) === 'seen') ? this.#thread(forum.open(id)) : this.#job(id))); page.scrollTop = top; decorateStaticKeys(page);
    if (this.leaf === 'talk') { this.#dots(); if (forum.state(id) !== 'seen') this.list.querySelector('.is-selected')?.classList.remove('is-new'); }
  }

  #person(by, small = '') {
    const who = by === 'me' ? { name: this.forum.name, about: t('farshore.you') } : personOf(by, i()), line = el('header'), words = el('span'); words.append(el('strong', '', who.name), who.about ? el('small', '', who.about) : ''); line.append(face(by === 'me' ? null : by, this.forum.name), words, el('time', '', small)); return line;
  }
  #words(text, name = 'fs-text') { const box = el('div', name); for (const part of text.split('\n')) box.append(part ? el('p', '', part) : el('p', 'is-gap')); return box; }
  #hang(id) { const img = el('img'), photo = this.roll.find((one) => one.id === id); img.alt = ''; if (!photo?.thumb) { img.classList.add('is-gone'); return img; } let url = this.urls.get(id); if (!url) this.urls.set(id, url = URL.createObjectURL(photo.thumb)); img.src = url; return img; }

  #thread(open) {
    if (!open) return []; const now = this.forum.hours, out = [], [first, ...rest] = open.posts, tag = el('small', 'fs-tag', TAGS[open.tag][i()]), head = el('h2', '', open.title);
    const lead = el('section', 'fs-lead'); lead.append(this.#person(first.by, agoText(now - first.at)), this.#words(first.text)); if (first.photo) lead.append(this.#hang(first.photo)); out.push(tag, head, lead);
    if (open.job && open.job.state !== 'seen') out.push(this.#errand(open.id, open.job)); else if (open.place) out.push(this.#where(open.place));
    if (rest.length) { const replies = el('section', 'fs-replies'); for (const post of rest) { const one = el('div', 'fs-post' + (post.by === 'me' ? ' is-mine' : '') + (post.by === open.posts[0].by ? ' is-poster' : '')); one.append(this.#person(post.by, agoText(now - post.at))); if (post.text) one.append(this.#words(post.text)); if (post.photo) one.append(this.#hang(post.photo)); if (post.place) one.append(this.#where(post.place)); replies.append(one); } out.push(replies); }
    if (open.says) {
      const box = el('section', 'fs-says'); box.append(el('h3', '', t(open.tell ? 'farshore.tell' : 'farshore.say'))); this.says = open.says.map((say, n) => { const b = el('button', 'fs-say'); b.append(key(String(n + 1)), el('span', '', say)); b.addEventListener('click', () => this.#answer(open.id, n)); box.append(b); return b; }); out.push(box);
    }
    return out;
  }
  #answer(id, n) { if (!this.forum.answer(id, n)) return; cue('ui_click'); this.#list(); this.#read(); if (this.leaf === 'talk') this.roller.scrollTop = this.roller.scrollHeight; focusEl(this.list.querySelector('.is-selected')); }

  // The head of it and what there is to say lie over the talk, on glass; it scrolls through under them
  #float() {
    const { page } = this, over = page.querySelector('.fs-with'), under = page.querySelector('.fs-says'); for (const pane of [over, ...page.querySelectorAll('.fs-say, .fs-write')]) { pane.classList.add('device-glass'); glaze(pane, { band: 14, reach: 42, split: .12 }); }
    page.style.setProperty('--over', `${over.offsetTop + over.offsetHeight + 18}px`); page.style.setProperty('--under', `${under ? under.offsetHeight + 36 : 24}px`);
  }

  // Down to what was said last, but not past the beginning of it
  #toLast() { const { roller } = this, last = [...roller.querySelectorAll('.fs-said:not(.is-more)')].at(-1); roller.scrollTop = roller.scrollHeight; if (last) roller.scrollTop = Math.min(roller.scrollTop, last.offsetTop - parseFloat(getComputedStyle(roller).paddingTop) - 24); }
  /** What has passed between the two of them, and what there is to say to it. */
  #chat(by) {
    const { forum } = this, now = forum.hours, who = personOf(by, i()), { items, says, typing } = forum.chat(by), head = el('header', 'fs-with'), name = el('span'), talk = el('div', 'fs-chat'), fresh = this.shownOf === by ? Math.floor(this.shown) : Infinity; this.shownOf = by; this.shown = items.length + (typing ? .5 : 0);
    name.append(el('strong', '', who.name), who.about ? el('small', '', who.about) : ''); head.append(face(by), name); let last = -Infinity, from = null, turn = null;
    // (what one of them says without a pause hangs together, with the face beside the last of it)
    const say = (who, name, mark = '') => { if (from !== who) { const mine = who === 'me', whole = el('div', 'fs-turn' + (mine ? ' is-mine' : '')); turn = el('div'); if (!mine) whole.append(face(who)); whole.append(turn); talk.append(whole); } const said = el('div', `fs-said${from === who ? ' is-more' : ''}${name}`); from = who; turn.append(said); return said; };
    for (const [n, item] of items.entries()) {
      if (item.at - last > .75) { talk.append(el('time', '', agoText(now - item.at))); from = null; }
      const said = say(item.by, n >= fresh ? ' is-fresh' : ''); if (item.text) said.append(this.#words(item.text)); if (item.photo) said.append(this.#hang(item.photo));
      if (item.job) turn.append(this.#errand(item.job.id, item.job)); last = item.at;
    }
    if (typing && by !== 'thirdwatch') { const dots = say(by, ' is-typing'); dots.append(el('i'), el('i'), el('i')); dots.setAttribute('aria-label', t('farshore.typing')); }
    // (nothing goes straight to her: it waits for a ship)
    else if (from === 'me' && by === 'thirdwatch') talk.append(el('small', 'fs-sent', t('farshore.carried')));
    if (!says) return [head, talk];
    if (says.names) return [head, talk, this.#called(says)];
    const box = el('section', 'fs-says'); if (says.tell) box.append(el('h3', '', t('farshore.tell')));
    this.says = says.list.map((say, n) => { const b = el('button', 'fs-say'); b.append(key(String(n + 1)), el('span', '', say)); b.addEventListener('click', () => this.#answer(says.id, n)); box.append(b); return b; }); return [head, talk, box];
  }

  // Asked what one is called: one of a few, or whatever is written
  #called({ id, list }) {
    const box = el('section', 'fs-says is-names'), row = el('div'), pool = NAMES[i()], from = this.pick ?? 0, said = (name) => { if (!this.forum.call(id, name)) return; cue('ui_click'); this.g.signed?.(this.forum.name); this.#frame(); };
    const some = [0, 1, 2].map((n) => pool[(from + n) % pool.length]).map((name) => { const b = el('button', 'fs-say'); b.append(el('span', '', name)); b.addEventListener('click', () => said(name)); return b; });
    const more = el('button', 'fs-say is-other'); more.append(el('span', '', '…')); more.setAttribute('aria-label', t('farshore.otherNames')); more.addEventListener('click', () => { this.pick = (from + 3) % pool.length; cue('ui_hover'); const next = this.#called({ id, list }); box.replaceWith(next); decorateStaticKeys(next); this.#float(); focusEl(this.says[0]); });
    const keep = list.map((say) => { const b = el('button', 'fs-say'); b.append(el('span', '', say)); b.addEventListener('click', () => { if (!this.forum.answer(id, 1)) return; cue('ui_click'); this.#frame(); }); return b; });
    this.says = [...some, more, ...keep]; row.append(...this.says); this.says.forEach((b, n) => b.prepend(key(String(n + 1))));
    const line = el('label', 'fs-write'), field = this.field = el('input'); field.maxLength = 16; field.autocomplete = 'off'; field.spellcheck = false; field.setAttribute('aria-label', t('farshore.write')); field.placeholder = t('farshore.write');
    const send = el('button', 'fs-send'); send.innerHTML = draw(SIGNS.send); send.setAttribute('aria-label', t('farshore.send')); send.addEventListener('click', () => { if (field.value.trim()) said(field.value.trim()); else field.focus(); }); this.send = send; line.append(field, send); box.append(row, line); return box;
  }

  #where(at) {
    const { text, away } = this.g.place(at), box = el('div', 'fs-where'), words = el('span'); words.append(el('strong', '', text), el('small', '', away)); box.append(words);
    if (this.g.canGo(at)) box.append(this.#go(at)); return box;
  }
  #go(at, main = false) { const b = el('button', 'fs-act device-act' + (main ? ' is-main' : '')); b.append(el('span', '', t('farshore.go'))); b.addEventListener('click', () => { cue('ui_click'); this.g.go(at); }); return b; }

  #job(id) {
    const { forum } = this, about = forum.about(id), { title, text } = forum.words(id), out = [el('small', 'fs-tag', t('farshore.work')), el('h2', '', title)], lead = el('section', 'fs-lead'), state = forum.state(id);
    const kept = forum.record.jobs[id]; if (about.letter) { const { posts } = forum.open(id); lead.append(this.#person(about.by, agoText(forum.hours - posts[0].at)), this.#words(posts[0].text)); } else lead.append(this.#person(about.by, kept ? agoText(forum.hours - kept.at) : ''), this.#words(text));
    out.push(lead, this.#errand(id, { ...about, state }));
    if (about.letter) { const more = forum.open(id).posts.slice(1); if (more.length) { const replies = el('section', 'fs-replies'); for (const post of more) { const one = el('div', 'fs-post'); one.append(this.#person(post.by, agoText(forum.hours - post.at)), this.#words(post.text)); replies.append(one); } out.push(replies); } }
    return out;
  }

  /** What is asked for, where, for what, and what can be done about it from here. */
  #errand(id, job) {
    const { forum } = this, box = el('section', 'fs-errand is-' + job.state), kept = forum.record.jobs[id], at = job.star ? job : null, wants = el('ul');
    job.want.forEach((want, n) => { const li = el('li', kept?.got?.[n] || job.state === 'done' ? 'is-got' : ''), tick = el('i'); tick.innerHTML = TICK; li.append(tick, el('span', '', wantText(want, job))); wants.append(li); });
    const facts = el('dl'), put = (name, value, small) => { const dd = el('dd', '', value); if (small) dd.append(el('small', '', small)); facts.append(el('dt', '', t(name)), dd); };
    if (at) { const { text, away } = this.g.place(at); put('farshore.where', text, away); } else put('farshore.where', t('farshore.anywhere')); put('album.standing', `+${job.pay}`); box.append(wants, facts);
    if (kept?.state === 'done') { if (kept.photo && !job.letter && !forum.about(id).letter) box.append(this.#hang(kept.photo)); return box; }
    const acts = el('div', 'fs-acts'); box.append(acts);
    if (job.state === 'open') { const take = this.act = el('button', 'fs-act device-act is-main'); take.append(el('span', '', t('farshore.take')), key('F')); take.addEventListener('click', () => { if (!forum.take(id)) return; cue('ui_click'); this.g.taken?.(id, job); this.#list(); this.#read(); }); acts.append(take); }
    if (job.state === 'taken') {
      const goable = at && this.g.canGo(at), bound = goable && this.g.isBound?.(at);
      if (bound) acts.append(el('p', 'fs-bound', t('farshore.bound'))); else if (goable) { const go = this.act = this.#go(at, true); go.append(key('F')); acts.append(go); }
      const fits = forum.fits(id, this.roll).slice(0, 8);
      if (fits.length) { const strip = el('div', 'fs-strip'); strip.append(el('small', '', t('farshore.fromRoll'))); for (const photo of fits) { const b = el('button'); b.append(this.#hang(photo.id)); b.addEventListener('click', () => { if (forum.hand(id, photo)) { cue('ui_click'); this.#list(); this.#read(); } }); strip.append(b); } box.append(strip); }
      const drop = el('button', 'fs-act device-act is-quiet'); drop.append(el('span', '', t('farshore.drop'))); drop.addEventListener('click', () => { cue('ui_click'); forum.drop(id); this.#list(); this.#read(); }); acts.append(drop);
    }
    return box;
  }

  // ---- putting up a picture -----------------------------------------------------------------------------
  /** From the album: which of the few lines goes with it. -> the thread, once it is up. */
  async post(photo) {
    this.#show(); this.sheet = false; this.leaf = 'talk'; this.#frame(); this.roll = await this.g.film.list().catch(() => []); if (!this.isOpen) return;
    this.act = null; this.page.classList.remove('is-chat'); this.roller = this.page; const box = el('section', 'fs-says'); box.append(el('h3', '', t('farshore.withIt')));
    const put = (n) => { const id = this.forum.post(photo, n); cue('ui_click'); this.at.talk = id; this.#list(); this.#read(); focusEl(this.list.querySelector('.is-selected')); };
    this.says = MOTTOS.map((words, n) => { const b = el('button', 'fs-say'); b.append(key(String(n + 1)), el('span', '', words[i()])); b.addEventListener('click', () => put(n)); box.append(b); return b; });
    const lead = el('section', 'fs-lead is-new'); lead.append(this.#hang(photo.id)); this.page.replaceChildren(el('small', 'fs-tag', TAGS.sights[i()]), el('h2', '', t('farshore.newPost')), lead, box); decorateStaticKeys(this.page); focusEl(this.says[0]);
  }

  #key(e) {
    const { code } = e, writing = !this.sheet && e.target === this.field; if (writing && code !== 'Escape' && !/^Arrow(Up|Down)$/.test(code)) { if (/Enter$/.test(code) && !e.isComposing) { if (!e.repeat) this.send.click(); return true; } e.stopImmediatePropagation(); return false; }
    const typing = e.target === this.field && this.sheet; if (!e.repeat) this.down.add(code); else if (typing && !this.down.has(code)) return true;
    if (code === 'Escape') { if (!e.repeat) this.close(true); return true; }
    if (this.sheet) { if ((code === 'Enter' || code === 'NumpadEnter') && (typing || document.activeElement === document.body)) { if (!e.repeat && !e.isComposing) this.#signed(); return true; } if (typing && !/^Arrow(Up|Down)$/.test(code)) { e.stopImmediatePropagation(); return false; } }
    if (!this.sheet && !e.repeat) {
      if (code === 'KeyQ' || code === 'KeyE') { cue('ui_click'); const n = LEAVES.length; this.#turn(LEAVES[(LEAVES.indexOf(this.leaf) + (code === 'KeyE' ? 1 : n - 1)) % n]); return true; }
      if (code === 'KeyF') { this.act?.click(); return true; }
      if (code === 'KeyR') { this.file?.click(); return true; }
      const says = /^(?:Digit|Numpad)([1-9])$/.exec(code); if (says) { this.says?.[says[1] - 1]?.click(); return true; }
    }
    if (e.repeat && /Enter$|^Space$/.test(code)) return true;
    if (code.startsWith('Arrow')) {
      const from = document.activeElement, dir = code.slice(5).toLowerCase(), listed = !this.sheet && this.list?.contains(from), read = !this.sheet && this.page?.contains(from);
      // Two columns side by side: across goes from the list to what can be done about it, and back to the same line.
      const next = listed && dir === 'right' ? this.act ?? this.page.querySelector('button:not(:disabled)')
        : read && dir === 'left' ? spatialTarget(from, dir, this.page) ?? this.list.querySelector('.is-selected')
          : this.shell.contains(from) ? spatialTarget(from, dir, this.shell) : initialFocus(this.shell);
      // (a thread with nothing in it to press is read with the same keys)
      if (read && !next || dir === 'right' && !next) this.roller.scrollBy({ top: dir === 'up' ? -160 : 160, behavior: 'smooth' }); else if (next) { focusEl(next); next.scrollIntoView({ block: 'nearest' }); cue('ui_hover'); } return true;
    }
    if (code === 'PageDown' || code === 'PageUp') { this.roller?.scrollBy({ top: (code === 'PageDown' ? .8 : -.8) * this.roller.clientHeight, behavior: 'smooth' }); return true; }
    return code === 'Tab' || code === 'Enter' || code === 'Space' || code === 'NumpadEnter' ? (e.stopImmediatePropagation(), false) : true;
  }
}
