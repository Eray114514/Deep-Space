// Farshore: a board that every ship carries a copy of. This is the whole of it but the page
// it is read on (forum-view.js): what has been posted by now, what has been answered, which
// jobs are open, taken and done, and what of it is news to the reader.
//
// Its clock (`record.hours`) counts the hours of the sky the reader has been about for, so an
// answer that takes three hours takes nine minutes of play, or no time at all if they sleep.
import { THREADS as TALK } from './threads.js';
import { LETTERS as WRITTEN } from './letters.js';
import { HILLS, HILL_JOBS } from './grounds.js';
import { REMARKS, ANY } from './chatter.js';
import { PEOPLE } from './people.js';
import { Jobs, hereFor, keyOf, shotDoes } from './jobs.js';
import { ordersAt, orderThanks, orderWords } from './board.js';
import { chanceThanks, chanceWords } from './chance.js';
import { Record } from './record.js';
import { strHash32 } from '../rng.js';

const FIRST_AGO = [52, 20, 9], ANSWER = 2, DAY_ONE = 5497, LIGHT = 2009;     // hours, hours, her days, days
export const MOTTOS = [['路过，拍了一张。', 'Passing by. Took one.'], ['没什么说的，看图。', 'Nothing to say. Have a look.'], ['给没去过的人看看。', 'For those who have not been.'], ['有人认得这是哪儿吗？', 'Does anyone know this place?']];
const LETTERS = [...WRITTEN, ...HILL_JOBS], THREADS = [...TALK, ...HILLS];
// Hours of the sky somebody is at it for, before it is sent: a second or so for a word, half a dozen for a long one
const writingFor = (text) => Math.min(.032, .0045 + (/[\u4e00-\u9fff]/.test(text) ? 1 : .4) * text.length * .0006);
const letterOf = Object.fromEntries(LETTERS.map((letter) => [letter.id, letter]));
const threadOf = Object.fromEntries(THREADS.map((thread) => [thread.id, thread]));

export class Forum {
  /**
   * g: { i(): 0 or 1, the language; say(kind), name(chinese); here(): { star, starName, worlds } of board.js, around(): the stars about;
   *      grant(id, points); film: { list() } }
   */
  constructor(g, record = new Record()) {
    this.g = g; this.record = record; this.hearers = new Set(); this.#jobs();
  }

  /** hear({ kind: 'letter' | 'dm' | 'reply' | 'done' | 'seen' | 'part', by, thread, job, title, text, pay }): something the reader would want to know. */
  onNews(hear) { this.hearers.add(hear); }
  #tell(news) { for (const hear of this.hearers) hear(news); }
  #say(pair) { return pair[this.g.i()]; }

  get hours() { return this.record.hours; }
  get name() { return this.record.name; }
  get signed() { return this.record.signed !== null; }
  /** Everybody is somebody here from the first day, under the number of their ship until they say otherwise. */
  sign(name) { this.record.name = name.trim().slice(0, 24); this.record.signed = this.record.hours; this.#birth(); this.record.save(); }
  rename(name) { const { record } = this; record.name = name.trim().slice(0, 16) || record.name; record.save(); }
  /** What was going to be written later is written now, or as soon as `after` has been said to the end. */
  hasten(id, after = null) {
    const { born } = this.record, last = after && this.record.said[after] ? Math.max(...this.#posts(after).map(({ at }) => at)) + .03 : 0, at = Math.max(this.hours, last);
    if (after && !this.record.said[after]) return; if (born[id] > at) { born[id] = at; this.record.save(); }
  }

  /** dt: hours of the sky that have gone by. */
  tick(dt) {
    const { record } = this, before = record.hours; if (!(dt > 0)) return; record.hours += dt;
    if (Math.floor(record.hours * 200) === Math.floor(before * 200)) return;        // (about once a second)
    if (Math.floor(record.hours * 20) !== Math.floor(before * 20)) { this.#over(); this.#birth(); record.save(); } this.#arrive(before - .05, record.hours);
  }

  /** What is written down has been added to from another computer. */
  reload() { this.record.reload(); this.offers = null; this.#jobs(); this.#birth(); }

  // ---- jobs ---------------------------------------------------------------------------
  #jobs() {
    this.taken = Object.entries(this.record.jobs).filter(([, { state }]) => state === 'taken').map(([id, kept]) => this.#open(id, kept)).filter(Boolean);
    this.jobs = new Jobs({ list: () => this.taken, settled: (job, i, by) => this.#settled(job, i, by), done: (job, by) => this.#finished(job, by) });
  }
  #open(id, kept) { const about = this.about(id); return about && { id, want: about.want, star: about.star, body: about.body, got: kept.got ??= about.want.map(() => false), held: 0 }; }
  /** What a job is: { want, star, body, kind, pay, by, dir }. */
  about(id) { const letter = letterOf[id]; return letter ? letter.job && { ...letter.job, by: letter.by, letter } : this.record.jobs[id]?.order ?? this.offers?.list.find((one) => one.id === id) ?? (this.record.chance?.id === id ? this.record.chance : null); }
  state(id) { return this.record.jobs[id]?.state ?? 'open'; }
  count() { return Object.values(this.record.jobs).filter(({ state }) => state === 'done').length; }
  words(id) {
    const { letter, ...order } = this.about(id) ?? {}; if (letter) return { title: this.#say(letter.title), text: this.#text(letter.posts[0][2], this.#bornAt(letter)) };
    if (order.chance) return chanceWords(order, { i: this.g.i(), say: this.g.say, when: this.g.when, far: this.g.far });
    return order.tpl ? orderWords(order, { i: this.g.i(), say: this.g.say, name: this.g.name }) : { title: '', text: '' };
  }

  take(id) {
    if (this.state(id) !== 'open') return false; const about = this.about(id); if (!about) return false;
    this.record.jobs[id] = { state: 'taken', at: this.hours, got: about.want.map(() => false), ...(about.letter ? {} : { order: about }) };
    if (about.chance) this.record.chance = null;
    this.taken.push(this.#open(id, this.record.jobs[id])); this.record.track = id; this.record.save(); return true;
  }
  drop(id) {
    if (this.state(id) !== 'taken') return; const { order } = this.record.jobs[id]; delete this.record.jobs[id]; this.taken = this.taken.filter((job) => job.id !== id);
    if (order && !order.chance) this.#next(order); if (this.record.track === id) this.record.track = this.taken.at(-1)?.id ?? null; this.record.save();
  }
  /** Somebody asks for something on the way (chance.js). It can be taken until its hour is over, and is news once. */
  chance(job) { this.record.chance = job; this.record.chances = (this.record.chances ?? 0) + 1; this.record.save(); this.#tell({ kind: 'chance', job: job.id, by: job.by, title: this.words(job.id).title }); }
  leave() { this.record.chance = null; this.record.save(); }
  #over() {
    const { record } = this; if (record.chance?.until < record.hours) this.leave();
    for (const { id } of [...this.taken]) { const order = record.jobs[id]?.order; if (order?.chance && order.until < record.hours) { const { title } = this.words(id); this.drop(id); this.#tell({ kind: 'late', by: order.by, title }); } }
  }
  /** Races that are asked for, and still to be ridden: [{ id, key, dir, sport, place, stand, way }]. */
  races() {
    return this.taken.flatMap(({ id, want, got }) => {
      const i = want.findIndex(({ race }, n) => race && !got[n]), at = i < 0 ? null : this.about(id); if (!at?.dir) return [];
      return [{ id, key: keyOf(at), dir: at.dir, sport: want[i].sport ?? 'board', place: want[i].race, stand: at.stand ?? null, way: at.way ?? null }];
    });
  }
  /** An order that is for another place of the same kind, because there is nothing to be had where it said. */
  moves(id, dir) { const order = this.record.jobs[id]?.order; if (!order) return false; order.dir = dir; this.record.save(); return true; }
  follow(id) { this.record.track = id; this.record.save(); }
  /** The one that is being seen to: the last taken, or the one that was chosen since. */
  get tracked() { return this.taken.find(({ id }) => id === this.record.track) ?? this.taken.at(-1) ?? null; }

  #next({ star, slot, id }) { const [, at] = id.split(':'), key = `${at || star}:${slot}`; this.record.rounds[key] = (this.record.rounds[key] ?? 0) + 1; this.offers = null; }

  #settled(job, i, by) {
    const kept = this.record.jobs[job.id]; kept.got[i] = true; if (by.photo) kept.photo = by.photo; if (by.name) kept.name = by.name; this.record.save();
    if (!job.got.every(Boolean)) this.#tell({ kind: 'part', job: job.id, title: this.words(job.id).title, want: job.want.find((_, n) => !job.got[n]) });
  }
  #finished(job, by) {
    const kept = this.record.jobs[job.id], { letter, pay } = this.about(job.id); this.taken = this.taken.filter((one) => one !== job);
    if (this.record.track === job.id) this.record.track = this.taken.at(-1)?.id ?? null;
    if (letter?.tell) { kept.state = 'seen'; kept.seenAt = this.hours; this.record.save(); this.#tell({ kind: 'seen', job: job.id, thread: job.id, chat: letter.dm ? letter.by : null, by: letter.by, title: this.#say(letter.title) }); return; }
    this.#close(job.id, kept, pay, by);
  }
  #close(id, kept, pay, by = {}) {
    kept.state = 'done'; kept.done = this.hours; const { letter, ...order } = this.about(id); if (!letter && !order.chance) this.#next(order);
    this.g.grant?.(`job:${id}`, pay); this.#birth(); this.record.save();
    this.#tell({ kind: 'done', job: id, thread: letter ? id : null, chat: letter?.dm ? letter.by : null, by: letter?.by ?? order.by, title: this.words(id).title, text: letter ? '' : this.#say((order.chance ? chanceThanks : orderThanks)(order)), pay, photo: by.photo ?? kept.photo });
  }

  /** Pictures already on the roll that would do: photos, newest first. */
  fits(id, photos) {
    const about = this.about(id), kept = this.record.jobs[id]; if (!about) return [];
    return photos.filter(({ key, things = [] }) => hereFor(about, key) && about.want.some((want, i) => want.shot && !kept?.got?.[i] && shotDoes(want, things)));
  }
  hand(id, photo) { const job = this.taken.find((one) => one.id === id); if (!job) return false; const before = this.taken; this.taken = [job]; try { return this.jobs.photo(photo.key, photo.things ?? [], { photo: photo.id }) > 0; } finally { this.taken = before.filter((one) => one !== job || this.state(id) === 'taken'); } }

  /** What there is to be taken: [{ id, by, title, text, star, body, kind, pay, state, first }]. */
  board() {
    const here = this.g.here?.(), { record } = this, out = [];
    for (const letter of LETTERS) if (letter.job && !letter.dm && this.#visible(letter) && !['done', 'seen'].includes(this.state(letter.id))) out.push({ id: letter.id, ...letter.job, by: letter.by, first: letter.first ?? 0, letter: true, ...this.words(letter.id), state: this.state(letter.id) });
    if (here) {
      if (this.offers?.star !== here.star) this.offers = { star: here.star, list: ordersAt(here, this.g.around?.() ?? [], record.rounds) };
      if (record.chance) out.push({ ...record.chance, ...this.words(record.chance.id), state: 'open' });
      const kept = Object.entries(record.jobs).filter(([id, { state, order }]) => state === 'taken' && order && !this.offers.list.some((one) => one.id === id)).map(([, { order }]) => order);
      for (const order of [...kept, ...this.offers.list]) if (this.state(order.id) !== 'done') out.push({ ...order, ...this.words(order.id), state: this.state(order.id) });
    }
    return out;
  }
  /** What has been taken on, what waits for a word, and what is behind one: newest first. */
  mine() {
    const rank = { seen: 0, taken: 1, done: 2 };
    return Object.entries(this.record.jobs).map(([id, kept]) => ({ id, ...kept, about: this.about(id) })).filter(({ about }) => about)
      .map(({ about, ...one }) => ({ ...one, by: about.by, star: about.star, body: about.body, world: about.world, kind: about.kind, dir: about.dir, want: about.want, pay: about.pay, letter: !!about.letter, ...this.words(one.id) }))
      .sort((a, b) => rank[a.state] - rank[b.state] || (b.done ?? b.at) - (a.done ?? a.at));
  }

  // ---- threads --------------------------------------------------------------------------
  #bornAt(piece) {
    if (piece.ago !== undefined) return -piece.ago; if (piece.first) return -FIRST_AGO[piece.first - 1];
    return this.record.born[piece.id] ?? Infinity;
  }
  #visible(piece) { return this.#bornAt(piece) <= this.hours; }
  // What is due to turn up is given its hour as soon as what it waits for is there
  #birth() {
    const { born, jobs, hours } = this.record, done = this.count();
    for (const { id, needs, wait = 0 } of LETTERS) if (needs && born[id] === undefined) {
      if (needs.signed) { if (this.signed) born[id] = this.record.signed + wait; }
      // (to those who have been about for long it is not said any more)
      else if (needs.said) { const said = this.record.said[needs.said]; if (said) born[id] = said.at + wait > hours - 1 ? said.at + wait : null; } else if (needs.job ? jobs[needs.job]?.state === 'done' : done >= needs.jobs) born[id] = (needs.job ? jobs[needs.job].done : hours) + wait;
    }
    for (const { id, after } of THREADS) if (after && born[id] === undefined) { if (after.hours) born[id] = after.hours; else if (done >= after.jobs) born[id] = hours + .6; }
  }

  #text(pair, at) {
    const day = DAY_ONE + Math.max(0, Math.round((at - (this.record.born['watch-1'] ?? at)) / 24)), lit = this.record.jobs['watch-5']?.done;
    return this.#say(pair).replace('{name}', this.name).replace('{day}', day).replace('{due}', DAY_ONE + LIGHT + Math.max(0, Math.round(((lit ?? at) - (this.record.born['watch-1'] ?? 0)) / 24)));
  }

  /** Every post of a thread, whenever it comes: [{ by, at, text, photo, place, mine }]. */
  #posts(id) {
    const { record } = this, own = record.mine.find((one) => one.id === id), out = [], run = (list, from) => { let at = from; for (const [by, wait, words, place = null] of list) { at += wait; out.push({ by, at, text: this.#text(words, at), ...(place?.job ? { job: place.job } : place && { place }) }); } return at; };
    if (own) {
      out.push({ by: 'me', at: own.at, text: this.#say(MOTTOS[own.say] ?? MOTTOS[0]), photo: own.photo });
      const seed = strHash32(own.id + own.photo), apt = own.kinds.flatMap((kind) => REMARKS[kind] ?? []), said = new Set(); let at = own.at, n = 0;
      const from = (list, k) => { const one = list.length && list[(seed >>> k) % list.length]; if (!one || said.has(one[0])) return; said.add(one[0]); at += .25 + ((seed >>> (k + 3)) % 9) / 7 * (1 + n++); out.push({ by: one[0], at, text: this.#say(one[1]) }); };
      from(apt, 0); from(apt, 5); if (said.size < 2 || seed % 3 === 0) from(ANY, 9); if (!said.size) from(ANY, 13);
      return out;
    }
    const piece = letterOf[id] ?? threadOf[id]; if (!piece) return out;
    run(piece.posts, this.#bornAt(piece));
    const said = record.said[id], kept = record.jobs[id];
    if (said) { const one = (piece.tell ?? piece.reply)[said.i]; out.push({ by: 'me', at: said.at, text: piece.names ? this.name : said.words ?? this.#say(one.say), ...(piece.names && { card: true }) }); if (piece.tell) { out.push({ by: piece.by, at: said.at + ANSWER, text: this.#text(one.then, said.at + ANSWER) }); if (piece.later) run(piece.later, said.at + ANSWER); } else run(one.then, said.at); }
    if (kept?.state === 'done' && piece.after) { if (kept.photo || kept.name) out.push({ by: 'me', at: kept.done, text: kept.name ?? '', photo: kept.photo ?? null, sent: true }); run(piece.after, kept.done); }
    return out.sort((a, b) => a.at - b.at);
  }

  #involves(id) { const { record } = this; return !!(record.said[id] || record.jobs[id] || record.mine.some((one) => one.id === id)); }
  #unread(id, posts) { const read = this.record.read[id] ?? 0; return posts.filter(({ at, by }, i) => i >= read && at > 0 && by !== 'me').length; }

  /** [{ id, tag, by, title, at, last, lastBy, n, unread, job, yours }], the last to be written in first. */
  threads() {
    const pieces = [...LETTERS, ...THREADS].filter((piece) => !piece.dm && this.#visible(piece)), { hours, record } = this;
    const list = pieces.map((piece) => { const posts = this.#posts(piece.id).filter(({ at }) => at <= hours); return { id: piece.id, tag: piece.tag, by: posts[0].by, title: this.#say(piece.title), at: posts[0].at, last: posts.at(-1).at, lastBy: posts.at(-1).by, n: posts.length - 1, unread: this.#unread(piece.id, posts), job: piece.job ? this.state(piece.id) : null, yours: this.#involves(piece.id) }; });
    for (const own of record.mine) { const posts = this.#posts(own.id).filter(({ at }) => at <= hours); list.push({ id: own.id, tag: 'sights', by: 'me', title: this.#ownTitle(own), at: own.at, last: posts.at(-1).at, lastBy: posts.at(-1).by, n: posts.length - 1, unread: this.#unread(own.id, posts), job: null, yours: true, photo: own.photo }); }
    return list.sort((a, b) => b.last - a.last);
  }
  #ownTitle({ world, kinds }) { const zh = !this.g.i(), what = kinds.slice(0, 2).map(this.g.say).join(zh ? '，' : ', '); return [world && this.g.name(world), what].filter(Boolean).join(zh ? '，' : ': ') || this.#say(['路上', 'On the way']); }

  /** One of them, read: { id, tag, title, posts, place, says: what the reader may say, tell: true when it is what was asked for, job }. */
  open(id) {
    const { record, hours } = this, own = record.mine.find((one) => one.id === id), piece = letterOf[id] ?? threadOf[id]; if (!own && !piece) return null;
    const posts = this.#posts(id).filter(({ at }) => at <= hours), state = piece?.job ? this.state(id) : null, tell = state === 'seen';
    record.read[id] = posts.length; record.save();
    const says = !record.said[id] && (tell ? piece.tell : piece?.reply)?.map(({ say }) => this.#say(say)) || null;
    return { id, tag: piece?.tag ?? 'sights', title: own ? this.#ownTitle(own) : this.#say(piece.title), posts, says, tell, place: piece?.place ?? (piece?.job?.star ? { star: piece.job.star, body: piece.job.body, kind: piece.job.kind, dir: piece.job.dir, named: piece.job.named } : null), job: state && { id, state, ...piece.job } };
  }

  // ---- what is written to the reader alone ----------------------------------------------------
  #chats(by = null) { return LETTERS.filter((letter) => letter.dm && (!by || letter.by === by) && this.#visible(letter)); }
  /** Everybody who has written: [{ by, last, lastBy, text, photo, unread, tell }], the last to have written first. */
  chats() {
    const { hours } = this, out = new Map();
    for (const letter of this.#chats()) {
      const posts = this.#posts(letter.id).filter(({ at }) => at <= hours), one = posts.at(-1), chat = out.get(letter.by) ?? { by: letter.by, last: -Infinity, unread: 0, tell: false }; out.set(letter.by, chat);
      chat.unread += this.#unread(letter.id, posts); chat.tell ||= this.state(letter.id) === 'seen'; if (one.at >= chat.last) Object.assign(chat, { last: one.at, lastBy: one.by, text: one.text, photo: one.photo ?? null });
    }
    return [...out.values()].sort((a, b) => b.last - a.last);
  }
  /** What has passed between the two: { by, items: [a post, with the job that comes with it], says: { id, tell, list } or null, typing }. */
  chat(by, { read = true } = {}) {
    const { record, hours } = this, items = []; let says = null, writing = false;
    for (const letter of this.#chats(by)) {
      const { id } = letter, all = this.#posts(id), posts = all.filter(({ at }) => at <= hours), state = letter.job ? this.state(id) : null, tell = state === 'seen', lines = tell ? letter.tell : letter.reply, whole = letter.posts.length;
      posts.forEach((post, n) => { const job = post.job ?? (letter.job && n === whole - 1 ? id : null); items.push({ ...post, letter: id, job: job && { id: job, state: this.state(job), ...letterOf[job].job } }); });
      const then = all.find((post) => post.at > hours && post.by === by); if (then) writing ||= then.at - hours < writingFor(then.text); if (read) record.read[id] = posts.length;
      // (the licence comes before anything else that may be said)
      if (lines && !record.said[id] && posts.length >= whole && !says?.names) says = { id, tell, names: !!letter.names, list: lines.map(({ say }) => say && this.#say(say)).filter(Boolean) };
    }
    if (read) record.save(); return { by, items: items.sort((a, b) => a.at - b.at), says, typing: writing };
  }

  /** What the reader is to be called from now on, said in answer to somebody who asked. */
  call(id, name) {
    const { record } = this; if (record.said[id] || !name.trim()) return false; this.rename(name);
    record.said[id] = { i: 0, at: this.hours, words: record.name }; record.read[id] = this.#posts(id).filter(({ at }) => at <= this.hours).length; record.save(); return true;
  }
  /** The reader says one of the things there are to say. */
  answer(id, i) {
    const piece = letterOf[id] ?? threadOf[id], { record } = this; if (!piece || record.said[id] || !(piece.tell ?? piece.reply)?.[i]) return false;
    if (piece.tell && this.state(id) !== 'seen') return false;
    record.said[id] = { i, at: this.hours }; if (piece.tell) this.#close(id, record.jobs[id], piece.job.pay); record.read[id] = this.#posts(id).filter(({ at }) => at <= this.hours).length; record.save(); return true;
  }

  /** A picture is put up: { id, key, world, things }. -> the thread it is in. */
  post(photo, say) {
    const id = `m${this.record.mine.length + 1}`; this.record.mine.push({ id, at: this.hours, photo: photo.id, world: photo.world ?? '', key: photo.key ?? null, kinds: (photo.things ?? []).map(({ kind }) => kind), say });
    this.record.read[id] = 1; this.record.save(); return id;
  }
  posted(photoId) { return this.record.mine.some(({ photo }) => photo === photoId); }

  /** How many posts wait to be read by whoever they are meant for. */
  waiting() { return this.waitingTalk() + this.waitingChats(); }
  waitingTalk() { return this.threads().filter(({ yours, tag, unread, job }) => job === 'seen' || unread && (yours || tag === 'letter')).length; }
  waitingChats() { return this.chats().filter(({ unread, tell }) => unread || tell).length; }

  #arrive(from, to) {
    for (const { id } of [...LETTERS, ...this.record.mine, ...THREADS]) {
      const letter = letterOf[id], involved = this.#involves(id); if (!letter && !involved) continue;
      const fresh = this.#posts(id).map((post, i) => ({ ...post, i })).filter(({ at, by }) => at > from && at <= to && by !== 'me' && at > 0), { heard = {} } = this; this.heard = heard;
      for (const post of fresh) {
        if (!involved && post.i && !letter?.dm) continue; const mark = `${id}:${post.i}`; if (heard[mark]) continue; heard[mark] = true;
        this.#tell({ kind: letter?.dm ? 'dm' : post.i ? 'reply' : 'letter', by: post.by, thread: id, chat: letter?.dm ? letter.by : null, title: letter ? this.#say(letter.title) : '', text: post.text }); break;
      }
    }
  }
}

/** "三号泊位的猫" and what is written small under it. */
export const personOf = (id, i) => { const who = PEOPLE[id]; return who ? { name: who.name[i], about: who.about[i], tint: who.tint, office: !!who.office } : null; };
export { keyOf };
