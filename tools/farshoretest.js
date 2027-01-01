// Farshore: that everything on it can be reached, every job can be done, and the letters
// come in the order they were written. No browser.
import assert from 'node:assert/strict';
import { Forum } from '../src/farshore/forum.js';
import { Record } from '../src/farshore/record.js';
import { THREADS as TALK, TAGS } from '../src/farshore/threads.js';
import { LETTERS as WRITTEN } from '../src/farshore/letters.js';
import { HILLS, HILL_JOBS } from '../src/farshore/grounds.js';
import { REMARKS, ANY } from '../src/farshore/chatter.js';
import { PEOPLE, RACERS } from '../src/farshore/people.js';
import { ordersAt, orderWords, orderThanks, SLOTS } from '../src/farshore/board.js';
import { stayLacks } from '../src/farshore/jobs.js';
import { SUBJECTS } from '../src/survey/subjects.js';
import { chanceFor, chanceWords, chanceThanks } from '../src/farshore/chance.js';
import { generateSystemSpec } from '../src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { getGalaxyConfig } from '../src/world-config.js';

const THREADS = [...TALK, ...HILLS], LETTERS = [...WRITTEN, ...HILL_JOBS];
const store = () => { const kept = new Map(); return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), kept }; };
const seed = getGalaxyConfig().seed, catalog = new GalaxyCatalog(seed), specOf = (id) => generateSystemSpec(seed, catalog.getSystem(id));
const specs = new Map(), spec = (id) => { if (!specs.has(id)) specs.set(id, specOf(id)); return specs.get(id); };

// ---- every word is there twice, and every name in it is somebody or somewhere ----------------
const pair = (words, where) => { assert.equal(words?.length, 2, `${where}: Chinese and English`); for (const s of words) assert.equal(typeof s, 'string', where); assert.ok(!/[\u4e00-\u9fff]/.test(words[1]), `${where}: no Chinese in the English`); };
const posts = (list, where) => list.forEach(([by, wait, words, at], i) => { if (at?.job) assert.ok(WRITTEN.find(({ id }) => id === at.job)?.job, `${where} ${i}: what job`); else if (at) { assert.ok(specOf(at.star).bodies.find(({ bodyId }) => bodyId === at.body)?.landable, `${where} ${i}: nowhere to land`); if (at.named) pair(at.named, where); } assert.ok(PEOPLE[by], `${where}: who is ${by}`); assert.ok(wait >= 0, `${where}: in order`); pair(words, `${where} ${i}`); assert.ok(words[0], where); });
const ids = new Set();
for (const piece of [...THREADS, ...LETTERS]) {
  assert.ok(!ids.has(piece.id), `twice: ${piece.id}`); ids.add(piece.id); pair(piece.title, piece.id); posts(piece.posts, piece.id); assert.ok(TAGS[piece.tag], piece.id);
  for (const { say, then } of [...(piece.reply ?? []), ...(piece.tell ?? [])]) { if (say || !piece.names) pair(say, piece.id); if (piece.tell) pair(then, piece.id); else posts(then, piece.id); }
  if (piece.after?.length) posts(piece.after, piece.id); if (piece.later) posts(piece.later, piece.id);
  for (const at of [piece.place, piece.job]) if (at?.star) {
    const body = spec(at.star).bodies.find(({ bodyId }) => bodyId === at.body); assert.ok(body, `${piece.id}: there is no ${at.body} at ${at.star}`);
  }
  for (const want of piece.job?.want ?? []) for (const kind of want.shot ?? []) assert.ok(SUBJECTS[kind], `${piece.id}: nothing knows ${kind}`);
  if (piece.job) assert.ok(piece.job.pay > 0 && (piece.after?.length || piece.tell), `${piece.id}: somebody answers`);
}
for (const [kind, list] of Object.entries(REMARKS)) { assert.ok(SUBJECTS[kind], kind); for (const [by, words] of list) { assert.ok(PEOPLE[by], by); pair(words, kind); } }
for (const [by, words] of ANY) { assert.ok(PEOPLE[by]); pair(words, by); }
for (const kind of Object.keys(SUBJECTS)) assert.ok(REMARKS[kind], `nobody has a word for ${kind}`);
for (const id of RACERS) assert.ok(PEOPLE[id]);
// What is said of a place is so
{ const barnard = spec('MW-0919'), ohm = barnard.bodies.find(({ bodyId }) => bodyId === 'planet-0'); assert.equal(ohm.name, '欧姆星'); assert.ok(ohm.tidallyLocked && ohm.landable); assert.match(barnard.stars[1].spectralClass, /^D/);
  const ran = spec('MW-0925'), vesta = ran.bodies.find(({ bodyId }) => bodyId === 'planet-2'); assert.equal(vesta.name, '维斯塔星'); assert.ok(vesta.landable && !vesta.tidallyLocked && vesta.type === 'lush' && ran.stars.length === 2 && ran.companion, 'Vesta has a morning, grass, and a third sun');
  const beagle = spec('MW-0903').bodies[0]; assert.ok(beagle.name === '贝格尔星' && beagle.tidallyLocked); const fram = spec('MW-0903').bodies.find(({ bodyId }) => bodyId === 'planet-2'); assert.ok(fram.name === '前进星' && fram.ringSystem.present);
  assert.equal(spec(HOME_SYSTEM_ID).stars.length, 2); assert.ok(spec(HOME_SYSTEM_ID).bodies.find(({ bodyId }) => bodyId === 'planet-1-moon-0').atmosphere.pressureBar < .05, 'Weddell has no sky'); }

// ---- the board -----------------------------------------------------------------------------------
const worldsOf = (id, marks = {}) => ({ star: id, starName: spec(id).name, worlds: spec(id).bodies.map((b) => ({ body: b.bodyId, name: b.name, type: b.type, giant: ['gas', 'gasGiant', 'iceGiant'].includes(b.type) || !b.landable, landable: b.landable, air: (b.atmosphere?.pressureBar ?? 0) > .05, wet: ['lush', 'ocean'].includes(b.type), rings: !!b.ringSystem?.present, moon: b.isMoon, locked: b.tidallyLocked, marks: marks[b.bodyId] ?? null, touched: false, near: b.bodyId === 'planet-0' })) });
const home = worldsOf(HOME_SYSTEM_ID, { 'planet-0': [{ kind: 'falls', dir: { x: 1, y: 0, z: 0 } }, { kind: 'slope', dir: { x: 0, y: 1, z: 0 } }, { kind: 'cliff', dir: { x: 0, y: 0, z: 1 } }] }), around = ['MW-0903', 'MW-0925', 'MW-0957'].map((id) => worldsOf(id));
const words = (order, i) => orderWords(order, { i, say: (kind) => kind, name: (zh) => zh });
{
  const once = ordersAt(home, around), again = ordersAt(home, around); assert.deepEqual(once, again, 'the same board for everyone'); assert.equal(once.length, SLOTS); assert.equal(new Set(once.map(({ id }) => id)).size, SLOTS);
  const kinds = new Set();
  for (let round = 0; round < 40; round++) for (const order of ordersAt(home, around, Object.fromEntries(Array.from({ length: SLOTS }, (_, s) => [`${HOME_SYSTEM_ID}:${s}`, round])))) {
    kinds.add(order.tpl); const body = spec(order.star).bodies.find(({ bodyId }) => bodyId === order.body); assert.ok(body, 'a world that is there'); assert.ok(order.pay > 0 && PEOPLE[order.by]); pair(orderThanks(order), order.tpl);
    for (const want of order.want) { for (const kind of want.shot ?? []) assert.ok(SUBJECTS[kind], kind); if (want.shot?.[0] === 'rings') assert.ok(body.ringSystem.present); if (want.shot?.[0] === 'parent') assert.ok(body.isMoon); if (want.shot?.includes('deck')) assert.ok(!body.landable); if (want.land) assert.ok(body.landable); if (want.shot?.some((k) => /sun(rise|set)/.test(k))) assert.ok(!body.tidallyLocked, 'no sunset where the sun stands still'); }
    for (const i of [0, 1]) { const { title, text } = words(order, i); assert.ok(title && text && !/[{}]/.test(title + text)); }
  }
  assert.ok(kinds.size >= 8, `all sorts of orders: ${[...kinds]}`);
  // Anywhere in the galaxy there is something to do
  for (const { id } of catalog.nearestSystems(catalog.getSystem(HOME_SYSTEM_ID).positionCells, 120)) { const board = ordersAt(worldsOf(id), around); assert.ok(board.length >= 4, `${id}: ${board.length}`); }
}

// ---- from the first day to the last letter -----------------------------------------------------------
const kept = store(), earned = {}, news = [];
const g = { i: () => 0, say: (kind) => kind, name: (zh) => zh, here: () => home, around: () => around, grant: (id, n) => { assert.ok(!earned[id], `paid twice: ${id}`); earned[id] = n; } };
let forum = new Forum(g, new Record(kept)); forum.onNews((one) => news.push(one));
assert.equal(forum.signed, false); forum.sign('2291'); assert.equal(forum.name, '2291'); assert.ok(forum.signed);
{ const board = forum.board(); assert.deepEqual(board.slice(0, 3).map(({ id }) => id), ['first-wall', 'first-race', 'first-name'], 'the first three are on top'); assert.equal(board.length, 3 + SLOTS); assert.ok(!board.some(({ id }) => id.startsWith('watch')), 'the Third Watch comes later'); }
assert.ok(forum.threads().length >= 25); assert.equal(forum.threads().filter(({ unread }) => unread).length, 0, 'nothing shouts on the first day'); assert.equal(forum.waitingTalk(), 0);
const live = (hours, step = .05) => { for (let t = 0; t < hours; t += step) forum.tick(step); };
// the office is the first to write, and only to somebody who is up: what one is from today, and a licence without a name
forum.tick(.03); assert.equal(forum.chats().length, 0, 'nobody writes to somebody asleep'); forum.hasten('hello-survey', 'hello-name'); forum.hasten('hello-name'); forum.tick(.01);
{ const [first] = forum.chats(); assert.ok(forum.chats().length === 1 && first.by === 'survey' && first.unread === 1, 'the office is the first to write'); assert.match(forum.chat('survey', { read: false }).items[0].text, /今天起，你就是踏勘员/); assert.equal(forum.chat('survey', { read: false }).says, null, 'the card is still to come'); forum.tick(.01); assert.ok(forum.chat('survey', { read: false }).typing, 'they are writing'); }
live(.1); { const { items, says } = forum.chat('survey'); assert.equal(items.length, 3); assert.ok(says.names); assert.deepEqual(says.list, ['就用编号 2291']); assert.ok(!forum.call(says.id, '   ')); assert.ok(forum.call(says.id, '  阿树  ')); assert.ok(!forum.call(says.id, '山雀'), 'once'); assert.equal(forum.name, '阿树'); }
live(.1, .01); { const { items } = forum.chat('survey'); assert.ok(items[3].card && items[3].text === '阿树', 'it is on the card'); assert.match(items[4].text, /^阿树，证件生效/); const { job } = items.at(-1); assert.ok(job.id === 'first-wall' && job.state === 'open', 'and with it the first thing to do'); forum.rename('阿树苗'); assert.equal(forum.chat('survey').items[3].text, '阿树苗', 'another name, another card'); forum.rename('阿树'); }
forum.hasten('hello-survey', 'hello-name'); live(.2, .01); { const { items, says } = forum.chat('bantang'); assert.match(items[0].text, /^阿树！！！第一天/, 'and a friend, who knows it'); assert.equal(says.list.length, 3); assert.ok(forum.answer(says.id, 0)); live(.1, .01); assert.match(forum.chat('bantang').items.at(-1).text, /先听/); }
{ const { says } = forum.chat('survey'); assert.equal(says.id, 'hello-survey'); assert.equal(says.list.length, 3); assert.equal(forum.waiting(), 0); assert.ok(forum.answer(says.id, 2)); live(.2); assert.match(forum.chat('survey').items.at(-1).text, /就是踏勘/); assert.ok(news.some(({ kind, chat }) => kind === 'dm' && chat === 'survey')); }
// (somebody who was named long before there was a card for it is not wished a good first day)
{ const old = new Record(store()); Object.assign(old, { name: '不着急', signed: 0, hours: 50 }); old.said['hello-name'] = { i: 0, at: .1, words: '不着急' }; const then = new Forum(g, old); then.tick(.1); live(0); assert.equal(old.born['hello-first'], null); then.tick(3); assert.ok(!then.chats().some(({ by }) => by === 'bantang')); then.rename('山雀'); assert.equal(then.name, '山雀'); }
const RHEA = `${HOME_SYSTEM_ID}/planet-0`, SAMOS = `${HOME_SYSTEM_ID}/planet-0-moon-0`, VESTA = 'MW-0925/planet-2';

assert.equal(forum.jobs.photo(RHEA, [{ kind: 'falls' }]), 0, 'nothing is handed in that was not asked for'); assert.ok(forum.take('first-wall')); assert.ok(!forum.take('first-wall'));
assert.equal(forum.jobs.photo(SAMOS, [{ kind: 'falls' }]), 0, 'not that world'); assert.equal(forum.jobs.photo(RHEA, [{ kind: 'river' }]), 0);
assert.equal(forum.jobs.shotWould(RHEA, [{ kind: 'falls' }]).length, 1); assert.equal(forum.jobs.photo(RHEA, [{ kind: 'falls' }, { kind: 'rainbow' }], { photo: 7 }), 1); assert.equal(forum.state('first-wall'), 'done'); assert.equal(earned['job:first-wall'], 40);
assert.equal(news.at(-1).kind, 'done'); live(4); { const { posts } = forum.open('first-wall'); assert.ok(posts.some(({ photo }) => photo === 7) && posts.at(-1).by === 'bantang', 'they answer'); }
assert.ok(news.some(({ kind, thread }) => kind === 'reply' && thread === 'first-wall')); assert.ok(news.some(({ kind, thread }) => kind === 'letter' && thread === 'watch-1'), 'the first letter comes after the first job');

// a picture from the roll will do as well
forum.take('first-name'); assert.equal(forum.fits('first-name', [{ id: 3, key: RHEA, things: [] }, { id: 4, key: SAMOS, things: [] }]).length, 1); assert.ok(forum.hand('first-name', { id: 4, key: SAMOS, things: [] })); assert.equal(forum.state('first-name'), 'taken');
assert.equal(forum.jobs.land(SAMOS), 1); forum = new Forum(g, new Record(kept)); forum.onNews((one) => news.push(one)); assert.deepEqual(forum.taken[0].got, [true, true, false], 'half a job is still half done tomorrow'); assert.equal(forum.jobs.named(SAMOS, { name: '第一个' }), 1); assert.equal(forum.state('first-name'), 'done');
forum.take('first-race'); assert.equal(forum.jobs.raced(RHEA, { place: 1, sport: 'bike', order: 'first-race' }), 0, 'that was on wheels'); assert.equal(forum.jobs.raced(RHEA, { place: 8, order: 'first-race' }), 1); live(6); assert.match(forum.open('first-name').posts.map(({ text }) => text).join(), /第一个.*册子归你了/s);

// staying: all of it at once, a moment's lapse forgiven, a long one not
const calm = { grass: true, falling: null, night: false, low: true, still: true, up: false, homeward: false, lamp: false };
assert.equal(stayLacks({ stay: 1, on: 'grass', low: true }, calm), null); assert.equal(stayLacks({ stay: 1, hour: 'night' }, calm), 'hour'); assert.equal(stayLacks({ stay: 1, lamp: true }, calm), 'lamp'); assert.equal(stayLacks({ stay: 1, lamp: false }, { ...calm, lamp: true }), 'lamp');
const keep = (s, now, key) => { for (let t = 0; t < s; t += .1) forum.jobs.stay(.1, key, now); };
forum.take('watch-1'); keep(20, calm, SAMOS); keep(.4, { ...calm, low: false }, SAMOS); assert.ok(forum.jobs.near.share > .6, 'standing up for a moment'); keep(6, { ...calm, low: false }, SAMOS); assert.ok(forum.jobs.near.share < .05); assert.equal(forum.jobs.near.lacks, 'low'); keep(31, calm, SAMOS);
assert.equal(forum.state('watch-1'), 'seen'); assert.equal(earned['job:watch-1'], undefined, 'she has not been told yet'); assert.ok(forum.waiting() > 0); assert.equal(forum.open('watch-1').says.length, 3); assert.ok(forum.answer('watch-1', 0)); assert.ok(!forum.answer('watch-1', 1)); assert.equal(earned['job:watch-1'], 25);
live(3); assert.match(forum.open('watch-1').posts.map(({ text }) => text).join(), /站起来这件事/); live(12);
const chapter = (id, now, key, how = 1) => { assert.equal(forum.take(id), true, `${id} is there`); keep(130, now, key); assert.equal(forum.state(id), 'seen'); assert.ok(forum.answer(id, how)); live(12); };
assert.match(forum.open('watch-1').posts.map(({ text }) => text).join(), /候鸟号.*还在飞/s, 'who she is comes out where everyone can read it');
assert.ok(!forum.board().some(({ id }) => id.startsWith('watch')) && !forum.threads().some(({ id }) => id === 'watch-2'), 'from then on she writes to the reader alone');
{ const { items, says } = forum.chat('thirdwatch'); assert.equal(items.length, 1); assert.equal(items[0].job.id, 'watch-2'); assert.equal(says, null, 'nothing to tell before it is done'); }
chapter('watch-2', { ...calm, falling: 'rain' }, SAMOS); assert.ok(forum.threads().some(({ id }) => id === 'sandpiper'), 'and who she is'); chapter('watch-3', { ...calm, night: true, up: true }, RHEA);
forum.take('watch-4'); assert.equal(forum.jobs.photo(RHEA, [{ kind: 'sunrise' }]), 0); forum.jobs.photo(VESTA, [{ kind: 'sunrise' }], { photo: 9 }); live(18); assert.ok(forum.chat('thirdwatch').items.some(({ by, photo }) => by === 'me' && photo === 9), 'the picture is in the chat'); assert.match(forum.open('first-light').posts[0].text, /阿树/);
forum.take('watch-5'); keep(12, { ...calm, night: true, lamp: true, homeward: true }, RHEA); assert.equal(forum.state('watch-5'), 'taken', 'from Vesta, and nowhere else'); keep(12, { ...calm, night: true, lamp: true, homeward: true }, VESTA); live(24);
{ const last = forum.open('watch-5').posts.map(({ text }) => text).join(); const due = +/第 (\d+) 天，22/.exec(last)[1]; assert.ok(due > 7500 && due < 7530); assert.match(forum.open('on-time').posts[0].text, /准点。/); assert.ok(!/[{}]/.test(last)); assert.ok(!forum.chat('thirdwatch').items.some(({ text }) => /[{}]/.test(text))); assert.equal(forum.chats().filter(({ by }) => by === 'thirdwatch').length, 1, 'one chat, however many letters'); }

// the rest of them can be done too, and then nothing of theirs is left on the board
for (const { id, job } of LETTERS) if (job && forum.state(id) !== 'done') {
  live(8); assert.ok(forum.take(id), `${id} came`); const key = job.star ? `${job.star}/${job.body}` : RHEA; for (const want of job.want) { if (want.shot) forum.jobs.photo(key, [{ kind: want.shot[0] }], { photo: 11 }); if (want.stay) keep(want.stay + 1, calm, key); if (want.race) { const { sport } = want; assert.equal(forum.jobs.raced(key, { place: want.race + 1, sport, order: id }), 0, `${id}: not good enough`); assert.equal(forum.jobs.raced(key, { place: 1, sport: sport ? undefined : 'bike', order: id }), 0, `${id}: ridden on something else`); assert.equal(forum.jobs.raced(key, { place: want.race, sport, order: id }), 1, id); } } if (forum.state(id) === 'seen') forum.answer(id, 0); assert.equal(forum.state(id), 'done', id);
}
live(10); assert.ok(!forum.board().some(({ letter }) => letter));

// an order: taken, left, taken again, done; and another in its place
{ const order = forum.board().find(({ tpl }) => tpl === 'place'); assert.ok(forum.take(order.id)); assert.equal(forum.board().find(({ id }) => id === order.id).state, 'taken'); const n = forum.board().length; forum.jobs.photo(`${order.star}/${order.body}`, [{ kind: order.kind }], { photo: 12 }); assert.equal(forum.state(order.id), 'done'); assert.ok(!forum.board().some(({ id }) => id === order.id)); assert.equal(forum.board().length, n); assert.ok(news.at(-1).text, 'the office says something');
  const other = forum.board()[0]; forum.take(other.id); forum.drop(other.id); assert.equal(forum.state(other.id), 'open'); assert.ok(!forum.board().some(({ id }) => id === other.id), 'given up, and something else instead'); }

// what is asked for on the way: only what is there, only while it is there, and nothing comes of leaving it
{ const now = { star: '0,0,0', body: 'planet-0', world: '瑞亚星', hours: forum.hours, eclipse: null, sunset: null, sunrise: null, falling: null, near: [], had: new Set() }, words = (job) => { for (const i of [0, 1]) { const { title, text } = chanceWords(job, { i, say: (kind) => kind, when: () => (i ? 'in 2 h' : '2 小时后'), far: () => '900 m' }); assert.ok(title && text && !/[{}]|undefined/.test(title + text), job.ask); if (i) assert.ok(!/[\u4e00-\u9fff]/.test(title + text)); } assert.equal(chanceThanks(job).length, 2); };
  assert.equal(chanceFor(now, 1), null, 'nothing there, nothing asked'); assert.equal(chanceFor({ ...now, falling: 'rain', had: new Set(['rain']) }, 1), null, 'nor what they have');
  for (const [what, ask] of [[{ eclipse: 1 }, 'eclipse'], [{ falling: 'storm' }, 'storm'], [{ falling: 'rain' }, 'rain'], [{ falling: 'snow' }, 'snow'], [{ sunset: .8 }, 'sunset'], [{ sunrise: .8 }, 'sunrise'], [{ near: [{ kind: 'falls', dir: { x: 1, y: 0, z: 0 }, far: 900 }] }, 'place']]) for (const n of [1, 2, 3]) { const job = chanceFor({ ...now, ...what }, n); assert.equal(job.ask, ask); assert.ok(job.until > now.hours && job.pay > 0); words(job); }
  assert.equal(chanceFor({ ...now, near: [{ kind: 'falls', dir: {}, far: 9000 }] }, 1), null, 'too far to walk'); const on = forum.board().length;
  const rain = chanceFor({ ...now, falling: 'rain' }, 101); forum.chance(rain); assert.equal(news.at(-1).kind, 'chance'); assert.ok(forum.board().some(({ id }) => id === rain.id), 'it can be read on the board too'); live(3); assert.equal(forum.record.chance, null, 'gone by itself'); assert.equal(forum.board().length, on);
  const again = chanceFor({ ...now, hours: forum.hours, falling: 'rain' }, 102); forum.chance(again); assert.ok(forum.take(again.id)); live(3); assert.equal(news.at(-1).kind, 'late'); assert.ok(!forum.taken.some(({ id }) => id === again.id));
  const last = chanceFor({ ...now, hours: forum.hours, falling: 'rain' }, 103); forum.chance(last); forum.take(last.id); assert.equal(forum.jobs.photo(RHEA, [{ kind: 'storm' }], { photo: 5 }), 1); assert.equal(forum.state(last.id), 'done'); assert.equal(earned[`job:${last.id}`], last.pay); assert.equal(forum.board().length, on, 'and nothing in its place'); live(4); }

// a picture put up is remarked on
{ const id = forum.post({ id: 21, key: RHEA, world: '瑞亚星', things: [{ kind: 'eclipse' }, { kind: 'falls' }] }, 1); assert.equal(forum.open(id).posts.length, 1); live(14); const { posts, title } = forum.open(id); assert.ok(posts.length >= 3 && posts.length <= 4, `${posts.length}`); assert.match(title, /瑞亚星/); assert.equal(new Set(posts.map(({ by }) => by)).size, posts.length); }
// and it is all there the next day
{ const again = new Forum(g, new Record(kept)); assert.equal(again.name, '阿树'); assert.equal(again.count(), forum.count()); assert.deepEqual(again.threads().map(({ id }) => id), forum.threads().map(({ id }) => id)); assert.ok([...kept.kept.values()].join('').length < 60000, 'and it is not large'); }
console.log(`Farshore: ${THREADS.length + LETTERS.length} threads, ${LETTERS.filter(({ job }) => job).length} jobs with somebody behind them, ${forum.count()} done, ${news.length} pieces of news. All right.`);
