// Farshore, tied to the game: its clock runs with the sky, what the traveller does is told to
// it, and what comes of that is told to them, on the wrist and in a line of the picture.
// `g` is what the game shows of itself (main.js).
import { Forum, personOf } from './forum.js';
import { ForumView, agoText, lacksText, wantText } from './forum-view.js';
import { Record } from './record.js';
import { Worlds, boardOf } from './worlds.js';
import { Wall } from './wall.js';
import { CHANCE, chanceFor } from './chance.js';
import { PEOPLE, faceOf } from './people.js';
import { Notes } from './notes.js';
import { LIVERIES, mayWear } from '../halcyon/ship/livery.js';
import { keyOf } from './jobs.js';
import { subjectName } from '../survey/surveyor.js';
import { formatPrompt } from '../key-glyphs.js';
import { starFigure } from '../hud-readings.js';
import { isChinese, t } from '../i18n/index.js';
import { localName } from '../i18n/names.js';

const LEAP = 200, GAP = 9, STALE = 300;      // hours of sky at one step that are still lived through; seconds between two things said, and for how long one is still news
const SHOWN = ['low', 'lamp', 'gaze', 'still'];      // what is lacking of a stay is said only once the place and the hour are right
const KEYS = { low: 'C', lamp: 'L' };
const HUNG = { 'first-wall': 'falls', 'watch-4': 'dawn' };      // whose pictures the port puts on its walls
const i = () => (isChinese() ? 0 : 1);
const raceTime = (s) => { const c = Math.round(s * 100); return `${Math.floor(c / 6000)}:${String(Math.floor(c / 100) % 60).padStart(2, '0')}.${String(c % 100).padStart(2, '0')}`; };

const SHORT = [12, 26];      // so long may an answer be to have a place on the wrist
export class Farshore {
  /**
   * g: { seed, star(): the one we are at, spec(), starById(id), nearest(cells, n), home: its key,
   *      live(): time goes on for the traveller, hours(), calm(): a word would not be in the way, say(words), cue(kind),
   *      key(): of the world one is on or over, foot(), standing(): what jobs.js asks of a stay, near(): the body one is at,
   *      asks(): somebody may ask for something on the way, idle(): and this is a moment for it, around(): what there is to ask for (chance.js; undefined: still looking),
   *      when(hour), far(metres): in words, go(at): make for it, canGo(at), bound(at), opened(), closed(byEscape), wristUp(), done(id, photo),
   *      file(): { label, run } of whatever else is to be seen at this desk, or null, spot(): { key, dir, world } of where one stands, boards(what): the boards of the port have to show this }
   */
  constructor(g, { surveyor, places, record = new Record() }) {
    this.g = g; this.surveyor = surveyor; this.places = places; this.record = record; this.queue = []; this.fresh = []; this.wait = 0; this.last = null; this.beat = 0;
    this.worlds = new Worlds({ seed: g.seed, star: g.starById, nearest: g.nearest, here: g.star });
    this.forum = new Forum({ i, say: subjectName, name: localName, when: g.when, far: g.far, here: () => this.#here(), around: () => this.worlds.around(), grant: (id, points) => surveyor.survey.grant(id, points) }, record);
    this.view = new ForumView({
      closed: (byEscape, then) => g.closed(byEscape, then), signed: () => this.boards(), standing: () => surveyor.survey.standing, film: surveyor.film,
      place: (at) => this.place(at), canGo: (at) => g.canGo(at), go: (at) => { g.go(at); this.redraw(); }, file: () => g.file?.() ?? null, isBound: (at, exact) => g.bound(at, exact),
      sound: (kind) => g.cue(kind),
      // (what is taken on is made for, unless one is on the way to something else)
      taken: (id, job) => { if (job.star && !g.bound(null)) g.go(job); },
      read: (id) => { this.fresh = this.fresh.filter(({ thread, chat }) => thread !== id && chat !== id); },
    }, { forum: this.forum });
    this.wall = new Wall({ film: surveyor.film, changed: () => this.boards() });
    this.forum.onNews((news) => this.#heard(news));
    surveyor.onKept((kept) => this.#pictured(kept));
    if (!this.signed) this.forum.sign('2291');
    this.notes = new Notes();
    this.line = document.createElement('div'); this.line.id = 'errand-line'; this.line.innerHTML = '<small></small><span></span><i><b></b></i>'; document.body.append(this.line);
  }

  /** another: it is somebody else's now, and what was waiting to be said was not for them. */
  reload(another = false) { this.forum.reload(); if (another) { this.wall.reload(); this.fresh = []; this.queue = []; } if (!this.signed) this.forum.sign('2291'); this.boards(); }

  get signed() { return this.forum.signed; }
  get isOpen() { return this.view.isOpen; }
  /** Somebody has written, and it has not been looked at yet. */
  get rung() { return this.fresh.some(({ kind, looked }) => kind === 'dm' && !looked); }

  // What the board is drawn up from
  #here() {
    const star = this.g.star(), spec = this.g.spec(); if (!star || !spec) return null; const key = (body) => keyOf({ star: star.id, body });
    return boardOf(star, spec, { near: this.g.near()?.bodyId, touched: (body) => key(body) === this.g.home || this.surveyor.survey.got(key(body)).size > 0,
      marks: (body) => (this.places.needsSurvey(key(body)) ? null : this.places.of(key(body)).filter(({ sort, kind }) => kind && sort !== 'near' && sort !== 'kept').map(({ kind, dir }) => ({ kind, dir }))) });
  }

  /** Where that is, in words: { text, away }. */
  place({ star, body, kind = null, named = null }) {
    const world = this.worlds.body(star, body), here = this.g.star()?.id === star, name = localName(world?.name ?? '');
    return { text: named ? `${name} · ${named[i()]}` : kind ? `${name} · ${subjectName(kind)}` : name, away: here ? t(this.g.near()?.bodyId === body && this.g.foot() ? 'farshore.underfoot' : 'farshore.sameStar')
      : `${localName(this.worlds.spec(star)?.name ?? '')} · ${t('farshore.lightYears', { n: starFigure(this.worlds.lightYears(star)).value })}` };
  }

  // ---- the page ------------------------------------------------------------------------
  /** leaf: 'talk' | 'dm' | 'work' | 'mine'. */
  open(leaf, id = null) { this.g.opened(); this.view.open(leaf, id); }
  post(photo) { this.g.opened(); this.view.post(photo); }
  /** What this place is to be called: asked for on a sheet, and written on the map. */
  name() {
    const at = this.g.spot?.(); if (!at) return; this.g.opened();
    this.view.openName({ was: this.places.nameAt(at.key, at.dir) ?? '', where: localName(at.world), named: (name) => { this.places.name(at.key, at.dir, name); this.named(at.key, name); this.g.say(() => t('wrist.nowNamed', { name })); } });
  }
  redraw() { this.view.redraw(); this.boards(); }
  /** What the port knows of the traveller, for whatever is written up there. */
  boards() {
    const { forum, wall } = this, written = ({ world, kind, by }) => [localName(world), kind && subjectName(kind), t('wall.by', { name: by })].filter(Boolean).join('  ·  ');
    this.g.boards?.({ name: forum.name ?? '', news: forum.waiting(), late: forum.state('watch-5') === 'seen' || forum.state('watch-5') === 'done',
      pictures: Object.fromEntries(Object.entries(wall.pictures).map(([slot, one]) => [slot, { data: one.data, words: (slot === 'dawn' ? `${t('wall.archive')}  ·  ` : '') + written(one) }])), hollow: { falls: t('wall.wanted') }, empty: { falls: t('wall.office') },
      runs: this.record.runs && { title: `${localName(this.record.runs.world)}  ·  ${t('wall.slope')}`, sub: `${(this.record.runs.long / 1000).toFixed(1)} km`, rows: this.record.runs.rows.map(({ id, time }) => ({ name: id === 'me' ? forum.name ?? '' : personOf(id, i()).name, time: raceTime(time), own: id === 'me' })) } });
  }
  close(byEscape = false, then = null) { this.view.close(byEscape, then); }
  /** What the ship may be painted in by now; what is new of it is said once. */
  may(livery) { return mayWear(livery, { standing: this.surveyor.survey.standing, done: (job) => this.forum.state(job) === 'done' }); }
  #coats() {
    const { record } = this, fresh = LIVERIES.filter((one) => one.needs && !record.coats.includes(one.id) && this.may(one)); if (!fresh.length) return;
    record.coats.push(...fresh.map(({ id }) => id)); record.save(); this.queue.push({ kind: 'coat', title: fresh.map(({ id }) => t('livery.' + id)).join(' · '), at: this.forum.hours, since: 0 });
  }
  /** What has been chosen to go about in. */
  wear(what, id) { const known = ({ kind }) => kind !== 'coat'; this.record.look[what] = id; this.record.save(); this.queue = this.queue.filter(known); this.fresh = this.fresh.filter(known); }
  /** What there is to be read first, or the board. */
  read() { const news = this.#news(), job = this.forum.tracked; if (news?.kind === 'chance') this.open('work', news.job); else if (news?.chat) this.open('dm', news.chat); else if (news?.thread) this.open('talk', news.thread); else if (news?.job) this.open('mine', news.job); else if (job) this.open('mine', job.id); else this.open('work'); }

  // ---- what is done, and what comes of it --------------------------------------------------
  #pictured({ id, key, seen = [] }) { if (!key) return []; const before = this.forum.taken; this.forum.jobs.photo(key, seen, { photo: id }); return before.filter((job) => !this.forum.taken.includes(job)).map(({ id: job }) => this.forum.words(job).title); }
  /** A race is over. told: as race.onFinish tells it, and { world, long } of the hill. */
  raced(told) {
    const { key, place, time, rivals, world, long, sport = 'board' } = told, { record } = this, had = record.runs, same = had?.course === told.course && had.key === key && (had.sport ?? 'board') === sport ? had : null;
    // (the port writes up the last hill that was ridden: whoever was on it, each at their best there)
    const best = new Map((same?.rows ?? []).map(({ id, time }) => [id, time])); for (const { id, time: t } of [{ id: 'me', time }, ...rivals]) if (t && !(best.get(id) <= t)) best.set(id, t);
    record.runs = { key, course: told.course, sport, world, long, rows: [...best].map(([id, time]) => ({ id, time: Math.round(time * 100) / 100 })).sort((a, b) => a.time - b.time) }; record.save();
    this.boards();
  }
  /** And this is how one came in where it was for somebody: { key, sport, order, place }. */
  placed({ key, ...told }) { this.forum.jobs.raced(key, told); }
  /** No race is to be had where one was asked for: the next run that is known there has it instead, or it is handed back. */
  noRace(id) {
    const about = this.forum.about(id); if (!about) return; const { star, body, dir } = about, near = (d) => d.x * dir[0] + d.y * dir[1] + d.z * dir[2] > 1 - 1e-6, [to] = this.places.runs(keyOf({ star, body })).filter((d) => !near(d)), tries = this.barren ??= new Set();
    if (to && !tries.has(id) && this.forum.moves(id, [to.x, to.y, to.z])) { tries.add(id); this.g.say(() => t('race.meetNone')); if (this.g.canGo(about)) this.g.go(this.forum.about(id)); } else if (!about.letter) { this.forum.drop(id); this.g.say(() => t('race.meetGone')); } this.boards();
  }
  named(key, name) { this.forum.jobs.named(key, { name }); }
  /** Which jobs a picture would settle. */
  would(key, seen) { return key ? this.forum.jobs.shotWould(key, seen).map(({ id }) => this.forum.words(id).title) : []; }

  #heard(news) {
    if (news.kind === 'done') {
      const about = this.forum.about(news.job), slot = HUNG[news.job];
      if (slot && news.photo) void this.wall.hang(slot, news.photo, { world: this.worlds.body(about.star, about.body)?.name ?? '', kind: about.kind ?? about.want.find(({ shot }) => shot)?.shot[0], by: this.forum.name });
      this.g.done?.(news.job, news.photo);
    }
    this.boards();
    if (this.isOpen && news.kind !== 'chance') return;      // (it is before their eyes)
    // (two answers in one thread are one piece of news)
    // (one more line from whoever is on show on the wrist: it goes on, and nothing is taken away)
    const on = this.g.wristUp?.() && news.thread && news.kind !== 'done' && this.fresh.includes(this.fore) && this.fore.thread === news.thread;
    if (news.thread && news.kind !== 'done') { this.queue = this.queue.filter(({ thread, kind }) => thread !== news.thread || kind === 'done'); this.fresh = this.fresh.filter(({ thread }) => thread !== news.thread); }
    const one = { ...news, at: this.forum.hours, since: 0 };
    if (on) { one.looked = true; this.fore = one; this.#fresh(one); this.g.cue(one.kind); } else this.queue.push(one);
  }
  #words(news) {
    if (news.kind === 'coat') return t('farshore.news.coat', { name: news.title });
    if (news.kind === 'late') return `${t('farshore.news.late')} · ${news.title}`;
    const who = news.by ? personOf(news.by, i()).name : '', key = ` · [Tab] ${t('farshore.look')}`;
    if (news.kind === 'done') return `${t('farshore.news.done')} · ${news.title} · ${t('album.standing')} +${news.pay}`;
    if (news.kind === 'part') return `${news.title} · ${t('farshore.news.part', { what: wantText(news.want) })}`;
    return (news.kind === 'chance' ? `${who} · ${news.title}` : t('farshore.news.' + news.kind, { who })) + key;
  }

  #fresh(news) { this.fresh = [news, ...this.fresh.filter((one) => one.kind !== 'done')].slice(0, 8); }

  /** Once a frame. dt: seconds of play. */
  update(dt) {
    const { g, forum } = this; if (!g.live()) { this.last = null; this.#line(null); return; }
    if (!this.told0) { this.told0 = true; this.boards(); }
    this.notes.update(dt, this.isOpen || g.wristUp?.());
    const hours = g.hours(), gone = this.last === null ? 0 : hours - this.last; this.last = hours;
    if (this.signed && gone > 0 && gone < LEAP) forum.tick(gone);
    if (this.isOpen && (this.shown = (this.shown ?? 0) - dt) <= 0) { this.shown = .5; this.view.pulse(); }
    const foot = g.foot(), key = g.key();
    if ((this.beat -= dt) <= 0) { this.beat = 1; if (foot) forum.jobs.land(key); this.#coats(); }
    const about = foot && forum.taken.some(({ want }) => want.some(({ stay }) => stay)) ? g.standing() : null, near = about && forum.jobs.stay(dt, key, about);
    this.#line(near && (near.share > .02 || SHOWN.includes(near.lacks)) ? near : null);
    this.#ask(dt, foot);
    this.wait -= dt; for (const news of this.fresh) news.since += dt; this.fresh = this.fresh.filter(({ since, kind }) => since < STALE || kind === 'seen');
    // (what is written to oneself comes in as it is written)
    const dm = this.queue.findIndex(({ kind, text }) => kind === 'dm' && text);
    if (this.queue.length && (dm >= 0 || this.wait <= 0) && g.calm()) {
      const [news] = this.queue.splice(Math.max(dm, 0), 1); if (dm >= 0) this.notes.push(news, () => g.cue('dm')); else { this.wait = GAP; g.say(() => this.#words(news)); g.cue(news.kind); } if (news.kind !== 'part') this.#fresh(news);
    }
  }

  // Now and then somebody has something to ask, of whoever happens to be there
  #ask(dt, foot) {
    const { g, forum } = this; if (!foot || !g.asks()) return; this.quiet = (this.quiet ?? CHANCE.every - CHANCE.first) + dt;
    if (this.quiet < CHANCE.every || !forum.count() || forum.record.chance || forum.taken.some(({ id }) => id.startsWith('c:')) || this.queue.length || !g.calm() || !g.idle()) return;
    this.quiet = CHANCE.every - 45; const now = g.around(); if (now === undefined) this.quiet = CHANCE.every; if (!now) return;      // (nothing: asked again in a while)
    const job = chanceFor({ ...now, had: this.surveyor.survey.got(now.key) }, forum.record.chances + 1); if (!job) return;
    this.quiet = 0; forum.chance(job);
  }

  // The stay that is being kept: what it is, what is wanting of it, and how much of it is over
  #line(near) {
    const { line } = this, on = !!near && !this.isOpen; if (line.classList.contains('is-on') !== on) line.classList.toggle('is-on', on); if (!on) { this.told = null; return; }
    const { job, want, share, lacks } = near, what = lacks && lacksText(lacks === 'lamp' ? (want.lamp ? 'lampOn' : 'lampOff') : lacks === 'gaze' && want.gaze !== 'up' ? 'homeward' : lacks), text = lacks ? `${KEYS[lacks] ? `[${KEYS[lacks]}] ` : ''}${what}` : wantText(want);
    if (this.told !== job.id + text) { this.told = job.id + text; line.children[0].textContent = this.forum.words(job.id).title; line.children[1].innerHTML = formatPrompt(text); }
    line.children[2].firstChild.style.transform = `scaleX(${share.toFixed(3)})`;
  }
  /** The star that is to be looked at, while that is all that is wanting. */
  get homeward() { const near = this.g.foot() ? this.forum.jobs.near : null; return !!near && near.want.gaze === 'faraday' && (near.lacks === 'gaze' || !near.lacks); }

  // ---- on the wrist --------------------------------------------------------------------------
  /** Whether this is what the wrist has to say first. */
  // What is new is on top once, when the wrist is next raised; after that what is being done comes first, and the tile keeps the count.
  first(place) {
    // (what has come and has not been told yet is there to be seen all the same)
    const part = ({ kind }) => kind === 'part'; for (const news of this.queue) if (!part(news)) this.#fresh(news); this.queue = this.queue.filter(part);
    const news = this.fresh.find(({ looked }) => !looked); this.fore = news ?? null; if (news) news.looked = true;
    return !!news || place !== 'ground' && !!this.forum.tracked;
  }
  /** The tile is touched: true if there is something new behind it that was not on show. */
  turn() { const [news] = this.fresh; if (!news || this.#news() === news) return false; this.fore = news; news.looked = true; return true; }
  #news() { return this.fresh.includes(this.fore) ? this.fore : this.forum.tracked ? null : this.fresh[0] ?? null; }
  tile() {
    if (this.fresh.length) return t('farshore.newTile', { n: this.fresh.length });
    const { taken } = this.forum; return taken.length ? t('farshore.takenTile', { n: taken.length }) : t('farshore.work');
  }
  card() {
    const { forum, g } = this, { chance } = forum.record, news = this.#news(), job = forum.tracked;
    if (chance && (news?.kind === 'chance' || !news && !job)) { const { title, text } = forum.words(chance.id); return { eyebrow: `${personOf(chance.by, i()).name}  ·  ${t('farshore.until', { when: g.when(chance.until) })}`, title, text,
      facts: [{ label: t('album.standing'), value: `+${chance.pay}` }], actions: [{ id: 'chance', label: t('farshore.take'), main: true }, { id: 'leave', label: t('farshore.leave') }] }; }
    if (news?.kind === 'coat') return { eyebrow: t('fleet.paint'), title: news.title, facts: [{ label: t('album.standing'), value: String(this.surveyor.survey.standing) }], actions: [{ id: 'seen', label: t('farshore.seenIt'), main: true }] };
    const open = { id: 'shore', label: t(news ? 'farshore.read' : 'farshore.open'), main: !!news || !job };
    if (news?.kind === 'dm') return this.#chatCard(news.chat, open);
    if (news) return { eyebrow: [news.kind === 'done' ? t('farshore.news.done') : t('farshore.news.' + news.kind, { who: personOf(news.by, i()).name }), agoText(forum.hours - news.at)].join('  ·  '), title: news.title, text: ['letter', 'reply'].includes(news.kind) ? news.text : '',
      facts: news.kind === 'done' ? [{ label: t('album.standing'), value: `+${news.pay}` }] : [], actions: [open] };
    if (!job) return { eyebrow: t('farshore.name'), title: t('farshore.free'), facts: [{ label: t('farshore.unread'), value: String(forum.waiting()) }, { label: t('album.standing'), value: String(this.surveyor.survey.standing) }], actions: [open] };
    const about = forum.about(job.id), at = about.star ? this.place(about) : { text: t('farshore.anywhere'), away: '' }, bound = about.star && g.bound(about);
    return { eyebrow: t('farshore.doing'), title: forum.words(job.id).title,
      facts: [{ label: t('farshore.where'), value: at.text }, ...(at.away ? [{ label: '', value: at.away }] : []), ...job.want.map((want, n) => ({ label: wantText(want), value: job.got[n] ? '✓' : '' }))].slice(0, 5),
      actions: [...(about.star && !bound ? [{ id: 'jobgo', label: t('farshore.go'), main: true }] : []), open] };
  }
  // What somebody has written, and what may be said to it there and then
  #chatCard(by, open) {
    const { items, says, typing } = this.forum.chat(by), mine = (one) => (one.by === 'me' ? `${t('farshore.you')}${i() ? ': ' : '：'}` : ''), some = items.filter(({ text }) => text).slice(-4), last = items.at(-1); this.queue = this.queue.filter(({ chat }) => chat !== by); this.saying = says && { ...says, by };
    // (a name is written on the card itself, and there is no room for that here)
    const lines = says?.names ? [] : says?.list ?? [], fit = lines.every((line) => [...line].length <= SHORT[i()]);
    return { eyebrow: `${t('farshore.dm')}  ·  ${agoText(this.forum.hours - last.at)}`, title: personOf(by, i()).name, text: some.map((one) => mine(one) + one.text.split('\n')[0]).join('\n') + (typing ? '\n…' : ''),
      chat: { by, tint: PEOPLE[by].tint, face: faceOf(by), said: [...some.map((one) => ({ own: one.by === 'me', text: one.text.replace(/\n+/g, '\n') })), ...(typing ? [{ own: false, text: '…' }] : [])] },
      rows: fit ? lines.map((label, n) => ({ id: 'say:' + n, label })) : [], actions: [says && (says.names || !fit) ? { ...open, label: t('farshore.answer') } : open] };
  }
  /** One of its buttons was pressed. True when the arm goes down for it. */
  press(id) {
    const { saying } = this;
    if (id.startsWith('say:')) { if (saying) this.forum.answer(saying.id, +id.slice(4)); return false; }
    if (id === 'shore') { this.read(); return true; }
    if (id === 'chance' || id === 'leave') {
      const { chance } = this.forum.record; this.fresh = this.fresh.filter(({ kind }) => kind !== 'chance'); if (!chance) return false;
      if (id === 'leave') { this.forum.leave(); return false; } this.forum.take(chance.id); if (chance.dir) this.g.go(chance); return false;
    }
    if (id === 'seen') { const news = this.#news(); this.fresh = this.fresh.filter((one) => one !== news); return false; }
    if (id === 'jobgo') { const { tracked } = this.forum; if (tracked) this.g.go(this.forum.about(tracked.id)); return false; }
    return false;
  }
}
