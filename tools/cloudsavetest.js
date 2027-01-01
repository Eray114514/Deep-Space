// Two computers and one account: whatever is done on either, in whatever order they come to speak, both end up
// with all of it, once. The rules of merge.js, then the whole of it against the real server over a database in memory.
import assert from 'node:assert/strict';
import { localDesk } from '../server/local.js';
import { merge } from '../src/account/merge.js';
import { Account, pack, unpack } from '../src/account/sync.js';
import { KEPT, outline } from '../src/account/keys.js';
import { Survey } from '../src/survey/record.js';
import { Places } from '../src/atlas/places.js';
import { Records } from '../src/surface/race/records.js';
import { Record } from '../src/farshore/record.js';
import { Forum } from '../src/farshore/forum.js';

const V = (x, y, z) => { const k = Math.hypot(x, y, z); return { x: x / k, y: y / k, z: z / k }; }, clone = (v) => JSON.parse(JSON.stringify(v)), plain = (v) => JSON.stringify(v, (_, o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort()) : o));
const shelf = () => { const kept = new Map(); return { kept, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) }; };
const G = { i: () => 0, say: (k) => k, name: (n) => n };

/** A computer with the game on it. */
function computer(ask) {
  const store = shelf(), own = { store, survey: new Survey(store), places: new Places(store), races: new Records(store), record: new Record(store) }; own.forum = new Forum({ ...G, grant: (id, n) => own.survey.grant(id, n) }, own.record); own.forum.sign('2291'); own.told = 0;
  own.account = new Account({ store, fetch: ask, taken() { own.told++; own.survey.reload(); own.places.reload(); own.races.reload(); own.forum.reload(); } });
  own.all = () => Object.fromEntries(Object.entries(KEPT).map(([k, at]) => [k, JSON.parse(store.getItem(at))])); return own;
}
const ride = (r, id, time, medal) => r.races.enter('0,0,0/planet-0', { id, dir: V(1, 0, 0), end: V(1, .1, 0), long: 900, drop: 200 }, { time, splits: [time / 2, time], medal });
const shoot = (c, key, kind, dir) => c.survey.enter(key, [{ kind, dir, figure: 9 }], [], key);

// ---- the rules
{
  const a = computer(), key = '0,0,0/planet-0'; shoot(a, key, 'falls', V(1, 0, 0)); ride(a, 'one', 60, 'silver'); a.places.toggle(key, 'peak', 3000, V(0, 1, 0)); const base = a.all(), all = ['survey', 'places', 'races', 'farshore'];
  assert.equal(plain(merge(base, base, base)), plain(Object.fromEntries(Object.entries(base).filter(([, v]) => v)))); assert.equal(plain(merge(null, base, null)), plain(merge(null, null, base)));
  const mine = clone(base), theirs = clone(base); mine.survey.standing += 5; theirs.survey.standing += 7; mine.places.worlds[key].kept = []; theirs.farshore.hours = 30; mine.farshore.name = '阿树'; theirs.farshore.look.ship = 'sand'; theirs.races.courses[Object.keys(theirs.races.courses)[0]].time = 50;
  const out = merge(base, mine, theirs), other = merge(base, theirs, mine); for (const k of all) assert.equal(plain(out[k]), plain(other[k]), `${k}: whoever comes first`);
  assert.equal(out.survey.standing, base.survey.standing + 12); assert.deepEqual(out.places.worlds[key].kept, [], 'let go of is let go of'); assert.equal(out.farshore.hours, 30); assert.equal(out.farshore.name, '阿树'); assert.equal(out.farshore.look.ship, 'sand'); assert.equal(Object.values(out.races.courses)[0].time, 50);
  assert.equal(plain(merge(theirs, theirs, out)), plain(merge(theirs, out, theirs)), 'nothing twice'); assert.equal(merge(theirs, out, theirs).survey.standing, out.survey.standing);
}

// ---- the whole of it
const desk = localDesk(), AT = 'https://play.test'; let asked = 0, down = false;
const line = () => { let jar = ''; return async (path, { method, body } = {}) => { asked++; if (down) throw new TypeError('offline'); const r = await desk.ask(new Request(AT + path, { method, headers: { origin: AT, cookie: jar }, ...(body && { body }) })); for (const c of r.headers.getSetCookie()) jar = /Max-Age=0/.test(c) ? '' : c.split(';')[0]; return r; }; };
const signIn = async (c, mail) => { await c.account.code(mail, 'zh-CN'); await c.account.login(mail, /\d{6}/.exec(desk.outbox.at(-1).subject)[0]); desk.db.exec('DELETE FROM counts'); await c.account.sync(); };
const MAIL = 'nova@example.com', HOME = '0,0,0/planet-0', MOON = '0,0,0/planet-0-moon-0', a = computer(line()), b = computer(line());
await a.account.sync(); assert.equal(asked, 0, 'who has not signed in asks for nothing');

shoot(a, HOME, 'falls', V(1, 0, 0)); a.forum.tick(8); a.forum.take('first-wall'); a.forum.jobs.photo(HOME, [{ kind: 'falls' }], { photo: 12 }); a.forum.post({ id: 12, key: HOME, world: '瑞亚', things: [{ kind: 'falls' }] }, 1); const earned = a.survey.standing; assert.ok(earned > 0 && a.forum.state('first-wall') === 'done');
shoot(b, MOON, 'crater', V(0, 0, 1)); ride(b, 'one', 70, 'bronze'); b.forum.tick(3); b.forum.post({ id: 12, key: MOON, world: '月', things: [] }, 0); const moon = b.survey.standing;
await signIn(a, MAIL); assert.equal(a.told, 0, 'nothing came'); await signIn(b, MAIL); assert.equal(b.told, 1); await a.account.sync(); assert.equal(a.told, 0, 'not asked again while nothing changed here');
ride(a, 'one', 65, 'silver'); await a.account.sync(); assert.equal(a.told, 1, 'it was behind, and read first'); await ((b.account.met = false), b.account.sync());
const level = () => { const x = a.account.here(), y = b.account.here(); delete x.places?.goal; delete y.places?.goal; assert.equal(plain(x), plain(y)); }; level();
assert.equal(a.survey.standing, earned + moon); assert.deepEqual([...b.survey.got(HOME)], ['falls']); assert.equal(b.forum.state('first-wall'), 'done'); assert.equal(b.races.all()[0].time, 65); assert.equal(b.races.all()[0].medal, 'silver'); assert.equal(a.races.all()[0].runs, 2);
// a picture is known by the computer it is on, and by no other
assert.equal(a.record.jobs['first-wall'].photo, 12); assert.equal(typeof b.record.jobs['first-wall'].photo, 'string'); assert.equal(a.record.mine.length, 2); assert.equal(new Set(a.record.mine.map(({ id }) => id)).size, 2); assert.equal(a.record.mine.filter(({ photo }) => photo === 12).length, 1); assert.ok(a.forum.posted(12)); assert.ok(a.forum.threads().length);

// both are out of reach for a while, and both are played
down = true; a.forum.rename('阿树'); await assert.rejects(a.account.sync(), { code: 'offline' }); assert.equal(a.account.state, 'trouble'); shoot(a, HOME, 'peak', V(0, 1, 0)); shoot(b, HOME, 'cliff', V(0, -1, 0)); ride(b, 'two', 40, 'gold'); const before = a.survey.standing + b.survey.standing - (earned + moon); down = false;
await Promise.all([a.account.sync(), a.account.sync(), b.account.sync()]); for (const c of [a, b, a]) { c.account.met = false; await c.account.sync(); } level(); assert.equal(a.survey.standing, before); assert.equal(b.forum.name, '阿树'); assert.deepEqual([...a.survey.got(HOME)].sort(), ['cliff', 'falls', 'peak']);
const quiet = asked; await a.account.sync(); assert.equal(asked, quiet);

// somebody else at the same computer: what is safe makes room, what is not comes along
await a.account.logout(); assert.equal(a.account.on, false); assert.ok(a.survey.standing > 0, 'what is here stays here'); const kim = computer(line()); shoot(kim, MOON, 'rays', V(1, 1, 0)); await signIn(kim, 'kim@example.com');
await signIn(a, 'kim@example.com'); assert.equal(plain(a.account.here().survey), plain(kim.account.here().survey), 'it is theirs now'); await a.account.logout(); await signIn(a, MAIL); assert.deepEqual([...a.survey.got(HOME)].sort(), ['cliff', 'falls', 'peak'], 'and back');
// the account is done away with: nothing is left there, all of it here
await b.account.forget(); assert.equal(desk.db.prepare('SELECT count(*) n FROM saves').get().n, 1); assert.ok(b.survey.standing > 0); assert.equal(b.account.on, false); a.account.met = false; await a.account.sync(); assert.equal(a.account.on, false, 'the other one finds itself signed out');

// ---- several games side by side
{
  const c = computer(line()), d = computer(line()), TWO = 'two@example.com', second = (own) => own.account.saves.of(2), play = (own, hours, name = '') => second(own).setItem(KEPT.farshore, JSON.stringify({ ...JSON.parse(own.store.getItem(KEPT.farshore)), hours, name })), kept = (own) => outline(second(own)), again = async (own) => { own.account.met = false; await own.account.sync(); };
  assert.equal(kept(c), null); shoot(c, HOME, 'falls', V(1, 0, 0)); play(c, 6, '小满'); await signIn(c, TWO); await signIn(d, TWO); assert.deepEqual(kept(d), { name: '小满', hours: 6, standing: 0, worlds: 0, medals: 0 }, 'the second one comes along'); assert.deepEqual([...d.survey.got(HOME)], ['falls']);
  const all = () => desk.db.prepare("SELECT account, data FROM saves WHERE account LIKE ?||'%' ORDER BY account").all(c.account.kept.id); assert.equal(all().length, 2, 'nothing is sent of one that nobody has begun');
  play(d, 9, '小满'); await d.account.sync(); await again(c); assert.equal(kept(c).hours, 9); const n = asked; await c.account.sync(); assert.equal(asked, n);
  // done away with: gone on both, and the first is not touched
  c.account.drop(2); await c.account.running; assert.equal(kept(c), null); assert.equal(all()[1].data, ''); await again(d); assert.equal(kept(d), null); assert.deepEqual([...d.survey.got(HOME)], ['falls']);
  // begun anew in its place
  play(d, 1, '阿树'); await d.account.sync(); await again(c); assert.equal(kept(c).name, '阿树');
  // gone on with on the other one meanwhile, or right now: it stays
  c.account.drop(2); await c.account.running; play(d, 3, '阿树'); await again(d); assert.equal(kept(d).hours, 3); await again(c); assert.equal(kept(c).hours, 3);
  c.account.drop(2); await c.account.running; d.account.playing = (slot) => slot === 2; await again(d); assert.equal(kept(d).hours, 3); d.account.playing = () => false; await again(c); assert.equal(kept(c).hours, 3);
  play(d, 5, '阿树'); await d.account.sync(); down = true; c.account.drop(2); await c.account.running?.catch(() => {}); down = false; assert.equal(kept(c), null); await again(c); assert.equal(kept(c).hours, 5, 'what had been played since is not lost');
  // one from before there were several
  const old = { ...c.account.kept, rev: c.account.kept.slots[1].rev, base: c.account.kept.slots[1].base }; delete old.slots; const e = computer(line()); for (const [k, v] of c.store.kept) if (!k.includes('#')) e.store.setItem(k, v); e.store.setItem('deepspace.account.v1', JSON.stringify(old)); const f = new Account({ store: e.store }); assert.equal(f.kept.slots[1].rev, old.rev); assert.deepEqual(f.kept.slots[1].base, old.base); assert.equal(f.kept.rev, undefined);
  await c.account.forget(); assert.equal(all().length, 0);
}

// how large it gets, and what comes from a later release is left alone
const big = {}; for (let i = 0; i < 1500; i++) big[`MW-${i}/planet-${i % 7}`] = { name: `世界${i}`, got: ['falls', 'peak', 'cliff'], last: i, spots: [['falls', i / 1500, .3, .5, 'dawn,rain']] }; const packed = await pack({ survey: { standing: 1, shots: 1, granted: [], worlds: big } }); assert.ok(packed.length < 120e3, `${packed.length}`); assert.equal(Object.keys((await unpack(packed)).survey.worlds).length, 1500);
const later = btoa(String.fromCharCode(...new Uint8Array(await new Response(new Blob([JSON.stringify({ v: 2, data: {} })]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()))); await assert.rejects(unpack(later), { code: 'newer' });
console.log(`Cloud save: two computers and ${asked} requests, all of it on both, ${Math.round(packed.length / 1024)} kB for 1500 worlds. All right.`);
