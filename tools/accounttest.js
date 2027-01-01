// The server of the cloud save, asked everything it may be asked, over a database in memory.
import assert from 'node:assert/strict';
import { localDesk } from '../server/local.js';
import { addressOf, masked } from '../server/account.js';

const AT = 'https://play.test', MINUTE = 60e3; let now = 1.7e12;
const github = { user: { id: 77, login: 'octo' }, mails: [{ email: 'Nova.Reed@example.com', primary: true, verified: true }] };
const desk = localDesk({ now: () => now, GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', async fetch(url, init) {
  if (url.endsWith('/access_token')) { const { code, client_secret: secret } = JSON.parse(init.body); return Response.json(code === 'good' && secret === 'secret' ? { access_token: 't' } : { error: 'bad' }); }
  assert.equal(init.headers.authorization, 'Bearer t'); return Response.json(url.endsWith('/emails') ? github.mails : github.user);
} });
/** A browser: it keeps its cookies. */
const browser = (ip = '1.1.1.1') => { const jar = new Map(); return async (method, path, body, { origin = AT, raw = false } = {}) => {
  const r = await desk.ask(new Request(`${AT}/api/${path}`, { method, headers: { ...(method !== 'GET' && origin && { origin }), 'cf-connecting-ip': ip, cookie: [...jar].map((one) => one.join('=')).join('; ') }, ...(body !== undefined && { body: raw ? body : JSON.stringify(body) }) }));
  for (const line of r.headers.getSetCookie()) { const [, name, value] = /^([^=]+)=([^;]*)/.exec(line); assert.match(line, /HttpOnly; Secure; SameSite=Lax/); if (/Max-Age=0/.test(line)) jar.delete(name); else jar.set(name, value); }
  const text = await r.text(); return { status: r.status, to: r.headers.get('location'), ...(text.startsWith('{') ? JSON.parse(text) : { text }) };
}; };
const sent = () => /\d{6}/.exec(desk.outbox.at(-1).subject)[0], MAIL = 'nova.reed@example.com';
const signIn = async (ask, mail) => { assert.equal((await ask('POST', 'code', { mail, lang: 'en' })).status, 200); return ask('POST', 'login', { mail, code: sent() }); };

// addresses
for (const bad of ['', 'a', 'a@b', 'a b@c.d', 'a@b.c\n', 'a@b.com,c@d.com', '<a@b.com>', `${'x'.repeat(130)}@b.com`, null]) assert.equal(addressOf(bad)?.includes?.('\n') ?? false, false), bad === 'a@b.c\n' || assert.equal(addressOf(bad), null, String(bad));
assert.equal(addressOf('  Nova@Example.COM '), 'nova@example.com'); assert.equal(masked('nova@example.com'), 'no***@example.com'); assert.equal(masked('ab@x.io'), 'a***@x.io');

// by mail
const a = browser(); assert.deepEqual(await a('GET', 'me'), { status: 200, to: null, in: false, ways: { mail: true, github: true } });
assert.equal((await a('GET', 'save')).status, 401); assert.equal((await a('PUT', 'save?rev=0', 'AAAAAAAAAA', { raw: true })).status, 401);
assert.equal((await a('POST', 'code', { mail: MAIL }, { origin: 'https://evil.test' })).status, 403); assert.equal((await a('POST', 'code', { mail: MAIL }, { origin: null })).status, 403); assert.equal((await a('POST', 'code', { mail: 'no' })).error, 'address');
assert.equal((await a('POST', 'code', { mail: MAIL, lang: 'zh-CN' })).status, 200); assert.deepEqual(desk.outbox.at(-1).to, [MAIL]); assert.match(desk.outbox.at(-1).subject, /是你的深空登录验证码/);
const first = sent(); assert.equal((await a('POST', 'code', { mail: MAIL })).error, 'often', 'not twice in a minute'); assert.equal(desk.outbox.length, 1);
const wrong = first === '000000' ? '000001' : '000000'; assert.equal((await a('POST', 'login', { mail: MAIL, code: wrong })).error, 'code'); assert.equal((await a('POST', 'login', { mail: 'other@example.com', code: first })).error, 'stale');
const both = await Promise.all([a('POST', 'login', { mail: MAIL, code: first }), browser()('POST', 'login', { mail: MAIL, code: first })]); assert.deepEqual(both.map(({ status }) => status).sort(), [200, 400], 'a code is good once');
now += MINUTE; const me = await signIn(a, MAIL); assert.equal(me.status, 200); const known = await a('GET', 'me'); assert.equal(known.in, true); assert.deepEqual(known.by, { mail: 'no***@example.com' });
// five tries, and ten minutes
now += MINUTE; await a('POST', 'code', { mail: 'x@example.com' }); for (let i = 0; i < 5; i++) await a('POST', 'login', { mail: 'x@example.com', code: sent() === '000000' ? '000001' : '000000' }); assert.equal((await a('POST', 'login', { mail: 'x@example.com', code: sent() })).error, 'stale', 'no sixth try');
now += MINUTE; await a('POST', 'code', { mail: 'x@example.com' }); now += 11 * MINUTE; assert.equal((await a('POST', 'login', { mail: 'x@example.com', code: sent() })).error, 'stale');

// the save: whoever comes second has to read first
const b = browser('2.2.2.2'); now += MINUTE; assert.equal((await signIn(b, ' NOVA.reed@example.com')).id, known.id, 'the same person on another computer');
const put = (ask, rev, data) => ask('PUT', `save?rev=${rev}`, data, { raw: true }); assert.equal((await a('GET', 'save')).data, null);
assert.equal((await put(a, 0, 'AAAAAAAAone')).rev, 1); assert.equal((await put(b, 0, 'AAAAAAAAtwo')).error, 'behind'); assert.equal((await b('GET', 'save')).data, 'AAAAAAAAone'); assert.equal((await put(b, 1, 'AAAAAAAAtwo')).rev, 2); assert.equal((await put(a, 1, 'AAAAAAAAsix')).status, 409); assert.equal((await a('GET', 'save')).data, 'AAAAAAAAtwo');
assert.equal((await put(a, 2, 'A'.repeat(700001))).status, 413); assert.equal((await put(a, 2, '<script>')).status, 400); assert.equal((await put(a, 'x', 'AAAAAAAA')).status, 400);

// several games: each has its own number, and one that is done away with leaves it behind
const two = (ask, method, rev, data) => ask(method, `save?slot=2${rev == null ? '' : `&rev=${rev}`}`, data, { raw: true }); assert.equal((await two(b, 'GET')).rev, 0); assert.equal((await two(b, 'PUT', 0, 'AAAAAAAAsecond')).rev, 1); assert.equal((await b('GET', 'save')).data, 'AAAAAAAAtwo');
assert.deepEqual(Object.entries((await b('GET', 'saves')).saves).map(([slot, { rev }]) => [slot, rev]), [['1', 2], ['2', 1]]); assert.equal((await two(b, 'DELETE', 5)).error, 'behind'); assert.equal((await two(b, 'DELETE', 1)).rev, 2); const ended = await two(b, 'GET'); assert.equal(ended.data, ''); assert.equal(ended.rev, 2);
assert.equal((await two(b, 'PUT', 2, 'AAAAAAAAthird')).rev, 3); for (const slot of [0, 4, 1.5, 'x', '']) assert.equal((await b('GET', `save?slot=${slot}`)).error, 'slot'); assert.equal((await browser()('GET', 'saves')).status, 401); assert.equal((await browser()('DELETE', 'save?slot=2&rev=3')).status, 401);

// GitHub: the same address is the same person, the window has to be the one that was opened here
const c = browser('3.3.3.3'), out = await c('GET', 'github'), { searchParams } = new URL(out.to); assert.equal(out.status, 302); assert.equal(searchParams.get('redirect_uri'), `${AT}/api/github/callback`);
assert.match((await c('GET', 'github/callback?code=good&state=other')).text, /postMessage\('no'\)/); assert.equal((await c('GET', 'me')).in, false);
const again = new URL((await c('GET', 'github')).to).searchParams.get('state'); assert.match((await browser()('GET', `github/callback?code=good&state=${again}`)).text, /'no'/, 'another browser'); assert.match((await c('GET', `github/callback?code=good&state=${again}`)).text, /postMessage\('in'\)/);
const via = await c('GET', 'me'); assert.equal(via.id, known.id); assert.deepEqual(via.by, { github: 'octo', mail: 'no***@example.com' }); assert.equal((await c('GET', 'save')).data, 'AAAAAAAAtwo');
github.user = { id: 78, login: 'cat' }; github.mails = [{ email: 'kim@example.com', primary: true, verified: false }]; const d = browser('4.4.4.4'), s = new URL((await d('GET', 'github')).to).searchParams.get('state'); await d('GET', `github/callback?code=good&state=${s}`); assert.deepEqual((await d('GET', 'me')).by, { github: 'cat' }, 'an address nobody has confirmed counts for nothing');

// nothing that could be read: no address and no open token in the database
const all = ['ways', 'codes', 'sessions', 'counts', 'accounts'].flatMap((table) => desk.db.prepare(`SELECT * FROM ${table}`).all()); assert.ok(!/nova\.reed|1\.1\.1\.1/i.test(JSON.stringify(all)));

// out, and gone
await b('POST', 'logout', {}); assert.equal((await b('GET', 'me')).in, false); assert.equal((await a('GET', 'me')).in, true);
assert.equal((await c('DELETE', 'me', {})).in, false); assert.equal((await a('GET', 'me')).in, false, 'every computer is out'); for (const table of ['saves', 'ways']) assert.equal(desk.db.prepare(`SELECT count(*) n FROM ${table} WHERE account = ?`).get(known.id).n, 0);
now += 366 * 24 * 60 * MINUTE; assert.equal((await d('GET', 'me')).in, false, 'a year is the longest');

// no more letters a day than there are to spare
let n = 0; for (let i = 0; i < 90; i++) { const r = await browser(`9.9.${i}.1`)('POST', 'code', { mail: `p${i}@example.com` }); if (r.status === 200) n++; else assert.equal(r.error, 'full'); } assert.equal(n, 70);
const many = browser('5.5.5.5'); now += 25 * 60 * MINUTE; let got = 0; for (let i = 0; i < 20; i++) if ((await many('POST', 'code', { mail: `q${i}@example.com` })).status === 200) got++; assert.equal(got, 12, 'nor from one place');
console.log(`Account: ${desk.outbox.length} letters, signing in by mail and GitHub, the save and its turns. All right.`);
