// The server side of the cloud save: signing in by a code sent by mail or by way of GitHub, and one packed
// save to an account. It runs on Cloudflare Pages (functions/api/[[path]].js) over D1, and in Node for the
// development server and the tests (server/local.js). What is in a save is the player's own business: it
// comes packed, is kept as it came, and is never opened here.
//
// env: { DB, RESEND_API_KEY, MAIL_FROM, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, fetch?, deliver?, now? }
import { codeMail } from './mail.js';

const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const CODE_FOR = 10 * MINUTE, TRIES = 5, SESSION_FOR = 365 * DAY, LARGEST = 700e3;
// The free plan sends a hundred letters a day, and the domain has other uses for some of them.
const LIMITS = { mailDay: [70, DAY], mailTo: [5, HOUR], mailGap: [1, 50e3], mailFrom: [12, HOUR], tryFrom: [60, HOUR], write: [150, HOUR] };
const SLOTS = 3;
const COOKIE = '__Host-deepspace', STATE = '__Host-deepspace-state';

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const bytes = (text) => new TextEncoder().encode(text);
const sha = async (text) => hex(await crypto.subtle.digest('SHA-256', bytes(text)));
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const sixDigits = () => { const a = new Uint32Array(1); do crypto.getRandomValues(a); while (a[0] >= 4294000000); return String(a[0] % 1e6).padStart(6, '0'); };
export const masked = (mail) => { const [name, host] = mail.split('@'); return `${name.slice(0, name.length > 3 ? 2 : 1)}***@${host}`; };
export const addressOf = (text) => { const mail = typeof text === 'string' ? text.trim().toLowerCase() : ''; return mail.length <= 120 && /^[^\s@<>"',;:\\()[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(mail) ? mail : null; };

class Refusal extends Error { constructor(status, code, more = {}) { super(code); Object.assign(this, { status, code, more }); } }
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const cookieOf = (request, name) => (request.headers.get('cookie') ?? '').split(/;\s*/).find((one) => one.startsWith(name + '='))?.slice(name.length + 1) ?? '';
const cookie = (name, value, age) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;

export async function account(request, env) {
  try { return await new Desk(request, env).answer(); } catch (error) {
    if (error instanceof Refusal) return json({ error: error.code, ...error.more }, error.status);
    console.error('account:', error?.message ?? error); return json({ error: 'broken' }, 500);
  }
}

class Desk {
  constructor(request, env) { this.request = request; this.env = env; this.url = new URL(request.url); this.db = env.DB; this.now = env.now?.() ?? Date.now(); this.fetch = env.fetch ?? ((...a) => fetch(...a)); }      // (Cloudflare will not have it called as anybody's own)
  run(sql, ...values) { return this.db.prepare(sql).bind(...values).run(); }
  one(sql, ...values) { return this.db.prepare(sql).bind(...values).first(); }

  async answer() {
    const { method } = this.request, path = this.url.pathname.replace(/^\/api\//, ''), what = `${method} ${path}`;
    if (!this.db) throw new Refusal(503, 'closed');
    // Nobody else's page may ask for anything to be done.
    if (method !== 'GET' && this.request.headers.get('origin') !== this.url.origin) throw new Refusal(403, 'origin');
    switch (what) {
      case 'GET me': return this.me();
      case 'DELETE me': return this.forget();
      case 'POST code': return this.code();
      case 'POST login': return this.login();
      case 'POST logout': return this.logout();
      case 'GET github': return this.github();
      case 'GET github/callback': return this.githubBack();
      case 'GET save': return this.load();
      case 'PUT save': return this.keep();
      case 'DELETE save': return this.drop();
      case 'GET saves': return this.standing();
      default: throw new Refusal(404, 'nothing');
    }
  }

  // ---- how often -------------------------------------------------------------------------
  async count(limit, who = '') {
    const [most, span] = LIMITS[limit], key = `${limit}:${who}`, until = this.now + span;
    const { n, until: free } = await this.one('INSERT INTO counts (key, n, until) VALUES (?1, 1, ?2) ON CONFLICT (key) DO UPDATE SET n = CASE WHEN until <= ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until <= ?3 THEN ?2 ELSE until END RETURNING n, until', key, until, this.now);
    if (n > most) throw new Refusal(429, limit === 'mailDay' ? 'full' : 'often', { wait: Math.ceil((free - this.now) / 1000) });
  }
  get from() { return this.request.headers.get('cf-connecting-ip') ?? 'here'; }

  /** The fingerprint of an address. The key to it is made once and stays in the database. */
  async print(text) {
    let kept = await this.one("SELECT value FROM secrets WHERE key = 'pepper'");
    if (!kept) { await this.run("INSERT INTO secrets (key, value) VALUES ('pepper', ?1) ON CONFLICT DO NOTHING", random(32)); kept = await this.one("SELECT value FROM secrets WHERE key = 'pepper'"); }
    const key = await crypto.subtle.importKey('raw', bytes(kept.value), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return hex(await crypto.subtle.sign('HMAC', key, bytes(text)));
  }
  async body() { let text; try { text = await this.request.text(); if (text.length > 2000) throw 0; const body = JSON.parse(text); if (!body || typeof body !== 'object') throw 0; return body; } catch { throw new Refusal(400, 'unread'); } }

  // ---- who it is --------------------------------------------------------------------------
  async who() {
    const token = cookieOf(this.request, COOKIE); if (!/^[0-9a-f]{64}$/.test(token)) return null;
    return (await this.one('SELECT account FROM sessions WHERE token = ?1 AND until > ?2', await sha(token), this.now))?.account ?? null;
  }
  async must() { const id = await this.who(); if (!id) throw new Refusal(401, 'out'); return id; }
  async me() {
    const ways = { mail: !!(this.env.RESEND_API_KEY || this.env.deliver), github: !!(this.env.GITHUB_CLIENT_ID && this.env.GITHUB_CLIENT_SECRET) }, id = await this.who(); if (!id) return json({ in: false, ways });
    const { results } = await this.db.prepare('SELECT kind, shown FROM ways WHERE account = ?1').bind(id).all(), save = await this.one('SELECT rev, at FROM saves WHERE account = ?1', id);
    return json({ in: true, id, ways, by: Object.fromEntries(results.map(({ kind, shown }) => [kind, shown])), rev: save?.rev ?? 0, at: save?.at ?? null });
  }
  /** ways: [[kind, who, shown]], the first being the one that was proved just now. Whoever is signed in already gains another way in. */
  async enter(ways) {
    let id = null; for (const [kind, who] of ways) id ??= (await this.one('SELECT account FROM ways WHERE kind = ?1 AND who = ?2', kind, who))?.account ?? null;
    id ??= await this.who(); const fresh = !id, token = random(32); id ??= random(12);
    await this.db.batch([
      ...(fresh ? [this.db.prepare('INSERT INTO accounts (id, made) VALUES (?1, ?2)').bind(id, this.now)] : []),
      ...ways.map(([kind, who, shown]) => this.db.prepare('INSERT INTO ways (kind, who, account, shown) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (kind, who) DO UPDATE SET shown = ?4').bind(kind, who, id, shown)),
      this.db.prepare('INSERT INTO sessions (token, account, until) VALUES (?1, ?2, ?3)').bind(await sha(token), id, this.now + SESSION_FOR),
      this.db.prepare('DELETE FROM sessions WHERE until <= ?1').bind(this.now),
    ]);
    return { id, cookie: cookie(COOKIE, token, SESSION_FOR / 1000) };
  }
  async logout() { const token = cookieOf(this.request, COOKIE); if (token) await this.run('DELETE FROM sessions WHERE token = ?1', await sha(token)); return json({ in: false }, 200, { 'set-cookie': cookie(COOKIE, '', 0) }); }
  /** The account and everything that was kept for it. */
  async forget() {
    const id = await this.must(); await this.db.batch([['saves', 'account'], ['ways', 'account'], ['sessions', 'account'], ['accounts', 'id']].map(([table, column]) => this.db.prepare(`DELETE FROM ${table} WHERE ${column} = ?1${table === 'saves' ? " OR account LIKE ?1 || '/%'" : ''}`).bind(id)));
    return json({ in: false }, 200, { 'set-cookie': cookie(COOKIE, '', 0) });
  }

  // ---- by mail ---------------------------------------------------------------------------
  async code() {
    const { mail: text, lang } = await this.body(), mail = addressOf(text); if (!mail) throw new Refusal(400, 'address');
    if (!this.env.RESEND_API_KEY && !this.env.deliver) throw new Refusal(503, 'closed');
    const who = await this.print(mail); await this.count('mailFrom', await this.print(this.from)); await this.count('mailGap', who); await this.count('mailTo', who); await this.count('mailDay');
    const code = sixDigits();
    await this.db.batch([
      this.db.prepare('INSERT INTO codes (who, code, until, tries) VALUES (?1, ?2, ?3, 0) ON CONFLICT (who) DO UPDATE SET code = ?2, until = ?3, tries = 0').bind(who, await this.print(`${who}:${code}`), this.now + CODE_FOR),
      this.db.prepare('DELETE FROM codes WHERE until <= ?1').bind(this.now), this.db.prepare('DELETE FROM counts WHERE until <= ?1').bind(this.now),
    ]);
    const letter = { from: this.env.MAIL_FROM || 'Deep Space <login@eray.top>', to: [mail], ...codeMail(code, lang === 'zh-CN') };
    if (this.env.deliver) await this.env.deliver(letter); else {
      const sent = await this.fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${this.env.RESEND_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify(letter) });
      if (!sent.ok) { console.error('mail:', sent.status, (await sent.text()).slice(0, 200).replaceAll(mail, '…')); await this.run('DELETE FROM counts WHERE key = ?1', `mailGap:${who}`); throw new Refusal(502, 'unsent'); }
    }
    return json({ sent: true, wait: LIMITS.mailGap[1] / 1000 });
  }
  async login() {
    const { mail: text, code } = await this.body(), mail = addressOf(text); if (!mail || !/^\d{6}$/.test(code ?? '')) throw new Refusal(400, 'code');
    await this.count('tryFrom', await this.print(this.from)); const who = await this.print(mail);
    const kept = await this.one('UPDATE codes SET tries = tries + 1 WHERE who = ?1 AND until > ?2 AND tries < ?3 RETURNING code', who, this.now, TRIES); if (!kept) throw new Refusal(400, 'stale');
    if (!same(kept.code, await this.print(`${who}:${code}`))) throw new Refusal(400, 'code');
    if (!await this.one('DELETE FROM codes WHERE who = ?1 AND code = ?2 RETURNING who', who, kept.code)) throw new Refusal(400, 'stale');      // (a code is good once)
    const { id, cookie: header } = await this.enter([['mail', who, masked(mail)]]); return json({ in: true, id }, 200, { 'set-cookie': header });
  }

  // ---- by way of GitHub --------------------------------------------------------------------
  get back() { return `${this.url.origin}/api/github/callback`; }
  github() {
    if (!this.env.GITHUB_CLIENT_ID) throw new Refusal(503, 'closed'); const state = random(20), to = new URL('https://github.com/login/oauth/authorize');
    to.search = new URLSearchParams({ client_id: this.env.GITHUB_CLIENT_ID, redirect_uri: this.back, scope: 'user:email', state });
    return new Response(null, { status: 302, headers: { location: String(to), 'cache-control': 'no-store', 'set-cookie': cookie(STATE, state, 600) } });
  }
  async githubBack() {
    const { searchParams } = this.url, state = cookieOf(this.request, STATE), code = searchParams.get('code'); if (!code || !state || !same(state, searchParams.get('state') ?? '')) return this.door('no');
    const ask = async (url, token) => { const r = await this.fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'deep-space' } }); return r.ok ? r.json() : null; };
    try {
      const r = await this.fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'deep-space' }, body: JSON.stringify({ client_id: this.env.GITHUB_CLIENT_ID, client_secret: this.env.GITHUB_CLIENT_SECRET, code, redirect_uri: this.back }) });
      const { access_token: token } = await r.json(); if (!token) return this.door('no');
      const [user, mails] = await Promise.all([ask('https://api.github.com/user', token), ask('https://api.github.com/user/emails', token)]); if (!user?.id) return this.door('no');
      // Who signed in by mail before is the same person here, if GitHub has had the address confirmed.
      const mail = addressOf(Array.isArray(mails) ? mails.find(({ primary, verified }) => primary && verified)?.email : null);
      const { cookie: header } = await this.enter([['github', String(user.id), String(user.login).slice(0, 40)], ...(mail && !mail.endsWith('@users.noreply.github.com') ? [['mail', await this.print(mail), masked(mail)]] : [])]);
      return this.door('in', header);
    } catch (error) { if (error instanceof Refusal) throw error; console.error('github:', error?.message); return this.door('no'); }
  }
  /** The small window GitHub was opened in says how it went, and shuts. */
  door(how, header = null) {
    const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'" }); headers.append('set-cookie', cookie(STATE, '', 0)); if (header) headers.append('set-cookie', header);
    const words = how === 'in' ? '已登录，可以关掉这个窗口了。 Signed in. You can close this window.' : '没有登录成功，关掉这个窗口再试一次。 Not signed in. Close this window and try again.';
    return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>DEEP SPACE</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0b0d0f;color:#e8eaeb;font:16px/1.7 system-ui"><p style="max-width:24em;padding:2em">${words}</p><script>try{new BroadcastChannel('deepspace-account').postMessage('${how}')}catch{}close()</script>`, { headers });
  }

  // ---- the saves -------------------------------------------------------------------------
  /** Of several games the first is kept under the account itself, as the only one was; the others under 'account/2'. */
  slot(id) { const n = Number(this.url.searchParams.get('slot') ?? 1); if (!Number.isInteger(n) || n < 1 || n > SLOTS) throw new Refusal(400, 'slot'); return n === 1 ? id : `${id}/${n}`; }
  async load() { const save = await this.one('SELECT rev, at, data FROM saves WHERE account = ?1', this.slot(await this.must())); return json(save ?? { rev: 0, at: null, data: null }); }
  /** Which there are, and how far each has come: { 1: { rev, at } }. */
  async standing() {
    const id = await this.must(), { results } = await this.db.prepare(`SELECT account, rev, at FROM saves WHERE account IN (${Array.from({ length: SLOTS }, (_, i) => `?${i + 1}`)})`).bind(...Array.from({ length: SLOTS }, (_, i) => (i ? `${id}/${i + 1}` : id))).all();
    return json({ saves: Object.fromEntries(results.map(({ account, rev, at }) => [account.slice(id.length + 1) || 1, { rev, at }])) });
  }
  /** What is done away with leaves its number behind, so that the other computers hear of it. */
  async drop() {
    const id = this.slot(await this.must()), rev = Number(this.url.searchParams.get('rev')); if (!Number.isInteger(rev) || rev < 1) throw new Refusal(400, 'rev');
    const gone = await this.one("UPDATE saves SET rev = rev + 1, at = ?1, data = '' WHERE account = ?2 AND rev = ?3 RETURNING rev, at", this.now, id, rev); if (!gone) throw new Refusal(409, 'behind'); return json(gone);
  }
  /** ?rev= the one this was made from. Where another computer has been first, it has to be read and put together there. */
  async keep() {
    const who = await this.must(), id = this.slot(who), rev = Number(this.url.searchParams.get('rev')); if (!Number.isInteger(rev) || rev < 0) throw new Refusal(400, 'rev');
    if (Number(this.request.headers.get('content-length') ?? 0) > LARGEST) throw new Refusal(413, 'large'); const data = await this.request.text(); if (data.length > LARGEST) throw new Refusal(413, 'large'); if (!/^[A-Za-z0-9+/]{8}/.test(data)) throw new Refusal(400, 'unread');
    await this.count('write', who);
    const kept = rev ? await this.one('UPDATE saves SET rev = rev + 1, at = ?1, data = ?2 WHERE account = ?3 AND rev = ?4 RETURNING rev, at', this.now, data, id, rev)
      : await this.one('INSERT INTO saves (account, rev, at, data) VALUES (?1, 1, ?2, ?3) ON CONFLICT DO NOTHING RETURNING rev, at', id, this.now, data);
    if (!kept) throw new Refusal(409, 'behind'); return json(kept);
  }
}
