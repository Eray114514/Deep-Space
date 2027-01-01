// The same desk in Node, over a database in memory: for the development server and the tests. Letters are not
// sent but put into `outbox`. There is no https here, so the cookies lose what asks for it.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { account } from './account.js';

/** As much of D1 as is used. */
function d1(db) {
  // (D1 takes ?1 … ?n in the order of their numbers, and so does this)
  const prepare = (sql, values = []) => ({
    bind: (...list) => prepare(sql, list),
    async first() { return db.prepare(sql).get(...values) ?? null; },
    async all() { return { results: db.prepare(sql).all(...values) }; },
    async run() { db.prepare(sql).run(...values); return { success: true }; },
  });
  return { prepare, async batch(list) { db.exec('BEGIN'); try { const out = []; for (const one of list) out.push(await one.run()); db.exec('COMMIT'); return out; } catch (error) { db.exec('ROLLBACK'); throw error; } } };
}

export function localDesk(more = {}) {
  const db = new DatabaseSync(':memory:'); db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const outbox = [], env = { DB: d1(db), deliver: async (letter) => { outbox.push(letter); more.told?.(letter); }, ...more };
  return { db, outbox, env, ask: (request) => account(request, env) };
}

/** For a node:http server. */
export async function serveAccount(desk, req, res) {
  const chunks = []; for await (const chunk of req) chunks.push(chunk);
  const headers = { ...req.headers }; if (headers.cookie) headers.cookie = headers.cookie.replace(/\bdeepspace/g, '__Host-deepspace');
  const answer = await desk.ask(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, ...(chunks.length && { body: Buffer.concat(chunks) }) }));
  for (const [name, value] of answer.headers) if (name !== 'set-cookie') res.setHeader(name, value);
  const cookies = answer.headers.getSetCookie().map((one) => one.replace('__Host-', '').replace('; Secure', '')); if (cookies.length) res.setHeader('set-cookie', cookies);
  res.writeHead(answer.status); res.end(Buffer.from(await answer.arrayBuffer()));
}
