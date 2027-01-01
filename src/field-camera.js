// Taking pictures on foot: the eye itself is the lens. The walker goes on walking, at the
// height of a walker, with the whole screen for a finder; what stands in it is named, and a
// picture that has been taken shrinks into a corner, is kept, and goes away by itself.
// (The lens that flies free is photo-mode.js.) `g` is what the game shows of itself (main.js).
import { subjectText, subjectName, workOn } from './survey/surveyor.js';
import { saveAs } from './survey/film.js';
import { clock } from './hud-readings.js';
import { formatPrompt, onInputDevice } from './key-glyphs.js';
import { tutorialHintsEnabled } from './game-prefs.js';
import { pad } from './pad-state.js';
import { onLanguageChange, t } from './i18n/index.js';
import { localName } from './i18n/names.js';

export const WIDEST = 16, LONGEST = 240;
const HALF_FRAME = 12;                                    // millimetres: half the height of the picture on the film
const CLOSER = 2.2;                                       // times, for as long as the button is held
const LEAST = 12, MOST = 36;                              // frames the shutter stays open for: the picture sharpens over the first of them, and the ground may ask for more
const SHOWN = 5.5, RISE = .3, TRIED = 'deepspace.camera.used', LEARNT = 4;
const { atan, tan, exp, log, min, max, PI } = Math;
const clamp = (v, a, b) => min(b, max(a, v)), smooth = (x) => { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); };
const el = (name, inside = '', tag = 'div') => { const e = document.createElement(tag); e.className = name; e.innerHTML = inside; return e; };
const degrees = (half) => 2 * atan(half) * 180 / PI, slope = (fov) => tan(fov * PI / 360);

export class FieldCamera {
  constructor(g, { canvas, surveyor }) {
    this.g = g; this.canvas = canvas; this.surveyor = surveyor;
    this.wanted = false; this.risen = 0; this.phase = 'live'; this.base = this.fov = 62; this.focal = this.lens = this.usual; this.ev = 0; this.down = new Set(); this.near = false;
    this.seen = []; this.job = null; this.since = 0; this.used = Number(localStorage.getItem(TRIED)) || 0;
    this.#draw(); this.#listen(); onLanguageChange(() => this.#write()); onInputDevice(() => this.#write());
  }

  /** The lens that sees as the bare eye does: with it nothing moves when one begins. */
  get usual() { return HALF_FRAME / slope(this.base); }
  get up() { return this.risen > 0; }
  /** The world stands still while the shutter is open. */
  get open() { return this.phase === 'open'; }
  get active() { return this.wanted || this.up; }
  /** What it adds to the exposure of the picture. */
  get gain() { return 2 ** (this.ev * smooth(this.risen)); }
  /** The finer the lens, the finer the turn of the head. */
  get lookScale() { return this.open ? 0 : this.up ? min(1, slope(this.fov) / slope(this.base)) : 1; }

  raise() {
    if (this.wanted) return true;
    if (!this.g.ready()) return false;
    this.wanted = true; this.then = null; this.near = false; this.focal = this.lens = this.usual; this.ev = 0; this.seen = []; this.since = 9; this.keys = 0;
    this.g.raised(); this.#write(); return true;
  }

  /** then: done once the eye is its own again. */
  lower(then = null) {
    if (then) this.then = then;
    if (!this.wanted) return;
    this.wanted = false; this.near = false; this.down.clear(); if (this.phase !== 'open') this.phase = 'live'; this.#putAway(); this.#frozen(false);
  }

  /** The mouse was let go (see the wrist's own): that only ends it, unless the player has gone to another window. */
  released() {
    if (this.g.stopped() || !this.wanted && !this.esc) return false;
    this.esc = true;
    if (this.wanted) setTimeout(() => { if (document.hidden || !document.hasFocus()) { this.esc = false; this.g.stop(); } else this.lower(); }, 80);
    return true;
  }

  // ---- each frame ----------------------------------------------------------------------

  /** Before the world is drawn. base: the lens of the bare eye, degrees. */
  update(dt, base) {
    this.base = base;
    if (this.wanted && !this.g.holds()) this.lower();
    if (this.open) { this.#show(0); return; }
    // (whatever was in the hands is put away first)
    const up = this.wanted && this.g.empty(); this.risen = clamp(this.risen + (up ? dt : -dt) / RISE, 0, 1);
    const pull = (this.down.has('Equal') ? 1 : 0) - (this.down.has('Minus') ? 1 : 0); if (pull) this.zoom(pull * dt * 1.1);
    const to = min(LONGEST, this.focal * (this.near ? CLOSER : 1)); this.lens = exp(log(this.lens) + (log(to) - log(this.lens)) * (1 - exp(-13 * dt)));
    this.fov = base + (degrees(HALF_FRAME / this.lens) - base) * smooth(this.risen);
    if (!this.up && this.then) { const go = this.then; this.then = null; go(); }
    if (this.wanted && this.risen >= 1 && this.phase === 'live') this.#lookAbout(dt);
    if (this.wanted && !this.taught && this.keys !== null && (this.keys += dt) > 14) this.#hints(false);
    this.#show(dt);
  }

  // What stands in the picture, looked for a little at every frame while nothing else is asked of it.
  #lookAbout(dt) {
    this.since += dt;
    if (!this.job && this.since > .45) { this.since = 0; this.job = this.surveyor.look(this.#tan()); }
    if (!this.job) return;
    const seen = workOn(this.job, .8); if (!seen) return;
    this.job = null; this.seen = seen; this.for = this.g.would?.(seen) ?? []; this.#name(this.surveyor.weigh(seen).items);
  }
  #tan() { const half = slope(this.fov); return [half * this.canvas.width / this.canvas.height, half]; }

  /** After the picture has been drawn. */
  afterDraw(canvas) {
    if (this.phase === 'asked') {
      if (!this.wanted) { this.phase = 'live'; return; }
      // The screen stays as it is; behind that the picture sharpens.
      const { ice } = this; if (ice.width !== canvas.width || ice.height !== canvas.height) { ice.width = canvas.width; ice.height = canvas.height; }
      ice.getContext('2d').drawImage(canvas, 0, 0);
      this.phase = 'open'; this.frames = 0; this.took = null; this.job = this.surveyor.look(this.#tan()); this.#frozen(true); return;
    }
    if (this.phase !== 'open') return;
    if (this.job && !this.took) { this.took = workOn(this.job, 3); if (this.took) this.job = null; }
    if (++this.frames < LEAST || !this.g.settled() && this.frames < MOST) return;
    this.#take(canvas);
  }

  /** The shutter. */
  shoot() {
    if (this.review?.of) { this.#putAway(); return false; }      // (nothing is taken of what is not seen)
    if (!this.wanted || this.phase !== 'live' || this.risen < 1) return false;
    this.#putAway(); this.phase = 'asked'; this.g.cue('shutter');
    if (this.used < LEARNT) try { localStorage.setItem(TRIED, ++this.used); } catch { /* private mode */ }
    return true;
  }

  #take(canvas) {
    const { width, height } = canvas, shot = document.createElement('canvas');
    shot.width = width; shot.height = height; shot.getContext('2d').drawImage(canvas, 0, 0);
    const seen = this.took ?? (this.job ? workOn(this.job) : []); this.job = this.took = null;
    this.phase = 'live'; const now = this.review = { canvas: shot, left: SHOWN, told: null, id: null }; this.#tell(now); this.#hang(shot); this.#frozen(false);
    if (!this.wanted) this.#putAway();
    this.last = this.surveyor.keep({ canvas: shot, fileName: this.g.fileName(), view: this.g.share(this.fov), seen }).then((told) => {
      this.roll = (this.roll ?? 0) + 1; Object.assign(now, { told, id: told.id, record: { things: told.items }, left: max(now.left, 2.5) }); if (this.review === now) this.#tell(now); else this.#murmur(told);
      return told;
    }, (error) => { console.error(error); this.#say(() => t('photo.failed')); });
  }

  // ---- looking at what has been taken ----------------------------------------------------

  /** The roll, the newest first; `by` from one to the next. */
  async browse(by = 0) {
    const { surveyor: { film } } = this; if (!this.wanted || this.phase !== 'live' || this.reading) return;
    this.reading = true; if (!this.review?.of) await this.last;         // (the one just taken is on its way in)
    const roll = await film.list().catch(() => []); this.reading = false; if (!this.wanted || this.phase !== 'live') return;
    if (!roll.length) { this.#say(() => t('camera.none')); return; }
    const at = roll.findIndex(({ id }) => id === this.review?.id), i = clamp((at < 0 ? 0 : at) + by, 0, roll.length - 1), record = roll[i];
    if (this.review?.id === record.id && by) return;
    const now = this.review = { left: Infinity, id: record.id, record, n: roll.length - i, of: roll.length }; this.large.style.setProperty('--ar', record.width / record.height || 16 / 9); this.#tell(now);
    if (record.thumb) { const small = await this.#picture(record.thumb); if (this.review !== now) return; this.#hang(small); }
    const whole = await film.original(record.id).catch(() => null); if (this.review !== now || !whole) return;
    const picture = await this.#picture(whole); if (this.review === now) this.#hang(picture);
  }
  async #picture(blob) { const img = new Image(); img.src = URL.createObjectURL(blob); try { await img.decode(); } catch { /* shown as it is */ } setTimeout(() => URL.revokeObjectURL(img.src), 2000); return img; }

  async download() {
    const { review } = this; if (!review) return;
    review.left = max(review.left, 2.5); await this.last;
    const blob = review.told?.blob ?? await this.surveyor.film.original(review.id); if (!blob) return;
    saveAs(blob, review.record?.fileName ?? this.g.fileName()); review.saved = true; if (this.review === review) this.#tell(review);
  }
  async discard() {
    const { review } = this; if (!review) return;
    await this.last; if (review.id == null) return;
    // (there is no getting it back: it is asked for twice)
    if (!(performance.now() < review.sure)) { review.sure = performance.now() + 2600; review.left = max(review.left, 2.8); this.#say(() => t('camera.sure')); return; }
    const { film } = this.surveyor, next = review.of ? (await film.list()).filter(({ id }) => id !== review.id)[clamp(review.of - review.n, 0, review.of - 2)] : null;
    await film.remove(review.id); this.g.cue('close'); this.#putAway(); this.#say(() => t('camera.discarded'));
    if (next) { this.review = { id: next.id }; this.browse(0); }
  }
  #putAway() { if (!this.review) return; this.review = null; this.at.classList.remove('is-shot', 'is-large'); this.#keysOf(); }

  zoom(by) { const { usual } = this; this.focal = clamp(this.focal * exp(by), min(WIDEST, usual), LONGEST); if (Math.abs(log(this.focal / usual)) < .02) this.focal = usual; }
  expose(by) { this.ev = clamp(Math.round((this.ev + by / 3) * 3) / 3, -3, 3); this.g.cue('hover'); }

  // ---- the keys ----------------------------------------------------------------------------

  #listen() {
    const on = (name, fn) => window.addEventListener(name, (e) => { if (this.wanted && !this.g.stopped() && fn(e) !== false) { e.stopImmediatePropagation(); e.preventDefault(); } }, { capture: true, passive: false });
    on('mousedown', (e) => { if (e.button === 0) this.shoot(); else if (e.button === 2) this.near = true; else return false; });
    on('contextmenu', () => {});
    on('wheel', (e) => {
      const by = -e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1) / 100;
      if (this.review?.of) { if (performance.now() > (this.turned ?? 0)) { this.turned = performance.now() + 140; this.browse(by > 0 ? -1 : 1); } } else this.zoom(by * .16);
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 2) this.near = false; }, true);
    window.addEventListener('blur', () => { this.near = false; this.down.clear(); });
    on('keydown', (e) => {
      if (e === this.raisedBy) return false;
      const { code } = e, { review } = this;
      if (code === 'Equal' || code === 'Minus' || code === 'NumpadAdd' || code === 'NumpadSubtract') { this.down.add(code === 'Equal' || code === 'NumpadAdd' ? 'Equal' : 'Minus'); return true; }
      const digit = /^(?:Digit|Numpad)([1-6])$/.exec(code)?.[1];
      if (e.repeat) return digit || /^(Key[PRQEFVXGMN]|Enter|Tab|Escape|Backspace|Delete)$/.test(code);
      switch (code) {
        case 'Enter': this.shoot(); return true;
        case 'Escape': this.esc = true; this.lower(); return true;
        case 'KeyP': this.lower(); return true;
        case 'KeyV': this.lower(() => this.g.freeLens()); return true;
        case 'KeyQ': case 'KeyE': if (review?.of) this.browse(code === 'KeyQ' ? 1 : -1); else this.expose(code === 'KeyQ' ? -1 : 1); return true;
        case 'KeyR': if (review?.of) this.#putAway(); else this.browse(); return true;
        case 'KeyX': if (review) this.#putAway(); return true;
        case 'KeyF': if (review) { this.download(); return true; } this.lower(); return false;
        case 'Backspace': case 'Delete': if (review?.of) this.discard(); else this.#putAway(); return true;
        case 'KeyG': this.lower(() => this.g.gun(-1)); return true;
        case 'Tab': case 'KeyM': case 'KeyN': this.lower(() => this.g.key(code)); return true;
        default: if (digit) { this.lower(() => this.g.gun(digit - 1)); return true; } return false;
      }
    });
    window.addEventListener('keyup', (e) => {
      if (/^(Equal|NumpadAdd)$/.test(e.code)) this.down.delete('Equal'); if (/^(Minus|NumpadSubtract)$/.test(e.code)) this.down.delete('Minus');
      if (e.code === 'Escape' && this.esc) { this.esc = false; this.g.holdMouse(); }
    }, true);
  }

  /** The key that begins it is not also the one that ends it. */
  key(event) { if (!this.raise()) return false; this.raisedBy = event; return true; }

  // ---- what is written over the picture ------------------------------------------------------

  #draw() {
    const at = this.at = el(''); at.id = 'field-camera'; at.setAttribute('aria-hidden', 'true');
    this.ice = el('fc-ice', '', 'canvas'); this.found = el('fc-found'); this.optics = el('fc-optics', '<span class="fc-ev"></span><span class="fc-mm"><b></b> mm</span><span class="fc-scale"><i></i></span>');
    const live = el('fc-live', '<i class="fc-corner"></i><i class="fc-corner"></i><i class="fc-corner"></i><i class="fc-corner"></i><svg class="fc-focus" viewBox="0 0 120 80"><path d="M1 17V1h16M103 1h16v16M119 63v16h-16M17 79H1V63"/></svg>'); live.append(this.found, this.optics);
    // the one just taken, in the corner; and one of the roll, large
    [this.card, this.large] = ['fc-card', 'fc-large'].map((name) => { const e = el(name), hung = el('fc-hung', '', 'figure'), told = el('fc-told'); e.append(hung, told); return Object.assign(e, { hung, told }); });
    this.hint = el('fc-keys'); this.said = el('fc-said'); at.append(this.ice, live, el('fc-dark'), this.card, this.large, this.hint, this.said); document.body.append(at);
    [this.evText, this.mm, this.mark] = [this.optics.querySelector('.fc-ev'), this.optics.querySelector('b'), this.optics.querySelector('i')];
  }

  #write() {
    if (!this.active) return;
    this.keysText = null;            // (the same words, and another table of keys)
    this.#hints(tutorialHintsEnabled() || this.used < LEARNT); this.#keysOf(); if (this.review) this.#tell(this.review);
    this.named = null; this.#name(this.surveyor.weigh(this.seen).items);
  }

  // The keys, along the bottom: for as long as they are being learnt, and while a picture is up.
  #hints(on) { this.keys = on ? 0 : null; this.taught = !on; this.#keysOf(); }
  #keysOf() {
    const { review } = this, text = review?.of ? t('camera.keysRoll') : review ? t(pad.active ? 'camera.keysShotPad' : 'camera.keysShot') : this.taught ? '' : t(pad.active ? 'camera.keysPad' : 'camera.keys');
    if (text === this.keysText && this.keysPad === document.body.classList.contains('input-gamepad')) return;
    this.keysText = text; this.keysPad = document.body.classList.contains('input-gamepad'); if (text) this.hint.innerHTML = formatPrompt(text); this.hint.classList.toggle('is-on', !!text);
  }

  // New ones first, and no more of them than can be read at a glance.
  #name(items) {
    const news = items.filter(({ fresh }) => fresh), rest = items.filter(({ fresh }) => !fresh), list = [...news, ...rest].slice(0, 5), asked = this.for ?? [], key = [...asked, ...list.map((i) => i.kind + (i.fresh ? '+' : '') + (i.figure ?? ''))].join();
    this.at.classList.toggle('has-news', news.length + asked.length > 0); if (key === this.named) return; this.named = key;
    // (somebody has asked for just this)
    const jobs = asked.slice(0, 2).map((title) => { const e = el('fc-job', '', 'span'); e.textContent = t('camera.asked', { title }); return e; });
    this.found.replaceChildren(...jobs, ...list.map((item) => { const e = el('fc-thing' + (item.fresh ? ' is-new' : ''), '', 'span'); e.textContent = subjectText(item); return e; }));
  }

  #hang(picture) {
    const { at, card, large, review } = this, whole = !!review?.of; (whole ? large : card).hung.replaceChildren(picture); at.classList.toggle('is-large', whole); at.classList.toggle('is-shot', !whole); this.#keysOf();
    if (whole) return;
    // what was on the whole of the screen goes into its corner
    const { left, top, width, height } = card.hung.getBoundingClientRect(); if (!width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    card.hung.animate([{ transform: `translate(${-left}px, ${-top}px) scale(${innerWidth / width}, ${innerHeight / height})`, offset: 0 }, { transform: 'none', offset: 1 }], { duration: 520, easing: 'cubic-bezier(.5, 0, .12, 1)' });
  }
  #tell(review) {
    const { told, record } = review, things = told?.items ?? record?.things ?? [], names = el('fc-names'), at = (review.of ? this.large : this.card).told;
    for (const thing of things.slice(0, 6)) { const e = el('fc-thing' + (thing.fresh ? ' is-new' : ''), '', 'span'); e.textContent = subjectText(thing); names.append(e); }
    const lines = names.childNodes.length ? [names] : [], gain = told?.gain ?? record?.gained ?? 0, foot = el('fc-foot');
    if (gain) { const e = el('fc-gain'); e.textContent = t('camera.gain', { n: gain }); foot.append(e); }
    if (told?.filled?.length) { const e = el('fc-page'); e.textContent = t(told.done ? 'camera.pageDone' : 'camera.page', { got: told.page.got, all: told.page.all, name: localName(this.g.told().world) }); foot.append(e); }
    if (review.of) { const e = el('fc-when'); e.textContent = [localName(record.world), record.place, record.hours == null ? '' : clock(record.hours)].filter(Boolean).join('  ·  '); foot.append(e); }
    for (const title of told?.sent ?? []) { const e = el('fc-sent'); e.textContent = t('camera.sent', { title }); lines.push(e); }
    const last = el('fc-last'); last.textContent = review.saved ? t('camera.saved') : review.of ? `${review.n} / ${review.of}` : told ? t(told.kept ? 'camera.kept' : 'camera.full') : ''; foot.append(last);
    at.replaceChildren(...lines, foot); at.classList.toggle('is-in', !!(told || record));
  }
  /** It was put away before the picture had been entered: what came of it is said all the same. */
  #murmur(told) { if (told.gain || told.sent?.length) this.#say(() => [...(told.sent ?? []).map((title) => t('camera.sent', { title })), told.items.filter(({ fresh }) => fresh).map(({ kind }) => subjectName(kind)).join(' · '), told.gain ? t('camera.gain', { n: told.gain }) : ''].filter(Boolean).join('  ·  ')); }

  // While it is up it is said over its keys, and otherwise where everything is.
  #say(words) {
    if (!this.on) { this.g.say(words); return; }
    this.said.innerHTML = formatPrompt(words()); this.said.classList.add('is-on'); clearTimeout(this.saying); this.saying = setTimeout(() => this.said.classList.remove('is-on'), 2600);
  }

  #frozen(on) { this.at.classList.toggle('is-open', on); }

  #show(dt) {
    const { at, review } = this, on = this.up || this.open, full = this.wanted && this.risen > .3;
    if (on !== this.on) { this.on = on; at.classList.toggle('is-on', on); document.body.classList.toggle('field-camera-up', on); }
    if (full !== this.full) { this.full = full; at.classList.toggle('is-full', full); }
    if (!on) return;
    // (on a busy computer it takes a while to be told what is on it: it stays up for that)
    if (review && (review.left -= dt) <= (review.told || review.of ? 0 : -12)) this.#putAway();
    const mm = Math.round(this.lens), { ev } = this, widest = min(WIDEST, this.usual);
    if (mm !== this.mmShown) { this.mmShown = mm; this.mm.textContent = mm; this.mark.style.left = (log(this.lens / widest) / log(LONGEST / widest) * 100).toFixed(1) + '%'; }
    if (ev !== this.evShown) { this.evShown = ev; this.evText.textContent = ev ? `EV ${ev > 0 ? '+' : '−'}${Math.abs(ev).toFixed(1)}` : ''; }
  }
}
