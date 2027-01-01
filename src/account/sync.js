// The cloud save, as the game keeps it: signs in and out, and sees to it that what is written down here and what
// is kept for the account come to the same. A player who has not signed in never causes a single request.
import { ACCOUNT_KEYS, KEPT } from './keys.js';
import { inward, merge, outward } from './merge.js';

const KEY = 'deepspace.account.v1', EVERY = 4 * 60e3, FORMAT = 1;
const read = (store, key) => { try { return JSON.parse(store?.getItem(key)) ?? null; } catch { return null; } };
const fingerprint = (data) => JSON.stringify(data);

async function through(stream, bytes) { const out = new Response(new Blob([bytes]).stream().pipeThrough(stream)); return new Uint8Array(await out.arrayBuffer()); }
export async function pack(data) { const bytes = await through(new CompressionStream('gzip'), new TextEncoder().encode(JSON.stringify({ v: FORMAT, data }))); let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); }
export async function unpack(text) { const { v, data } = JSON.parse(new TextDecoder().decode(await through(new DecompressionStream('gzip'), Uint8Array.from(atob(text), (c) => c.charCodeAt(0))))); if (v !== FORMAT) throw new Failure('newer'); return data; }
export class Failure extends Error { constructor(code, wait = 0) { super(code); this.code = code; this.wait = wait; } }

export class Account {
  /** taken(): what is written down here was added to from another computer, and is to be read again. */
  constructor({ store = globalThis.localStorage, fetch: ask = (...a) => fetch(...a), taken = () => {}, changed = () => {}, now = () => Date.now() } = {}) {
    Object.assign(this, { store, ask, taken, changed, now }); this.state = 'idle'; this.met = false;
    // { on, id: whose what is here is, device, rev, at, base: what both had when they last agreed, by }
    this.kept = { on: false, id: null, rev: 0, at: null, base: null, by: {}, ...read(store, KEY) }; this.kept.device ??= Math.random().toString(36).slice(2, 10);
  }
  get on() { return this.kept.on; }
  #save() { try { this.store?.setItem(KEY, JSON.stringify(this.kept)); } catch { /* private mode */ } }
  #say(state) { this.state = state; this.changed(); }

  async call(method, path, body = null, text = false) {
    let r; try { r = await this.ask(`/api/${path}`, { method, cache: 'no-store', credentials: 'same-origin', ...(body !== null && { body: text ? body : JSON.stringify(body) }) }); } catch { throw new Failure('offline'); }
    let answer = null; try { answer = await r.json(); } catch { throw new Failure('closed'); }      // (a copy of the game with nobody behind it)
    if (!r.ok) throw new Failure(answer.error ?? 'broken', answer.wait ?? 0); return answer;
  }

  // ---- signing in and out ------------------------------------------------------------------
  /** Who is signed in, and which ways there are: { in, ways, by }. */
  async me() { const me = await this.call('GET', 'me'); if (me.in) { this.kept.by = me.by; if (!this.kept.on) await this.#entered(me.id); else this.#save(); } else if (this.kept.on) this.#out(); return me; }
  code(mail, lang) { return this.call('POST', 'code', { mail, lang }); }
  async login(mail, code) { await this.call('POST', 'login', { mail, code }); return this.me(); }
  async #entered(id) {
    // What belongs to somebody else here, and is safe with them, makes room. What nobody has yet comes along.
    const { kept } = this, other = kept.id && kept.id !== id; if (other) { const safe = kept.base && fingerprint(this.here()) === fingerprint(kept.base); Object.assign(kept, { base: null, rev: 0, makeRoom: !!safe }); }
    Object.assign(kept, { on: true, id }); this.#save(); this.changed();
  }
  #out() { this.kept.on = false; this.kept.by = {}; this.#save(); this.#say('idle'); }
  async logout() { await this.sync().catch(() => {}); await this.call('POST', 'logout', {}); this.#out(); }
  /** What is on this computer stays here. */
  async forget() { await this.call('DELETE', 'me', {}); Object.assign(this.kept, { id: null, rev: 0, at: null, base: null }); this.#out(); }

  // ---- what is kept --------------------------------------------------------------------------
  here() { return outward(Object.fromEntries(ACCOUNT_KEYS.map((key) => [key, read(this.store, KEPT[key])]).filter(([, v]) => v !== null)), this.kept.device); }
  #take(data) { const own = inward(data, this.kept.device); for (const key of ACCOUNT_KEYS) if (own[key] !== undefined) this.store?.setItem(KEPT[key], JSON.stringify(own[key])); else this.store?.removeItem(KEPT[key]); }

  /** Both come to the same. One at a time; whoever asks meanwhile waits for the one that runs. */
  sync() { return this.running ??= this.#sync().finally(() => { this.running = null; }); }
  async #sync() {
    const { kept } = this; if (!kept.on) return false; if (this.met && fingerprint(this.here()) === fingerprint(kept.base)) { if (this.state !== 'idle') this.#say('idle'); return false; }
    this.#say('busy');
    try {
      for (let turn = 0; ; turn++) {
        if (!this.met || turn) {
          const cloud = await this.call('GET', 'save');
          if (cloud.rev !== kept.rev || !kept.base) {
            const theirs = cloud.data ? await unpack(cloud.data) : null;
            if (theirs) {
              const mine = this.here(), both = kept.makeRoom ? theirs : merge(kept.base, mine, theirs); Object.assign(kept, { base: theirs, makeRoom: false });
              if (fingerprint(both) !== fingerprint(mine)) { this.#take(both); kept.rev = cloud.rev; kept.at = cloud.at; this.#save(); this.taken(); }
            } else { kept.base = null; kept.makeRoom = false; }
            kept.rev = cloud.rev; kept.at = cloud.at; this.#save();
          }
          this.met = true;
        }
        const mine = this.here(); if (kept.base && fingerprint(mine) === fingerprint(kept.base)) break;
        try { const { rev, at } = await this.call('PUT', `save?rev=${kept.rev}`, await pack(mine), true); Object.assign(kept, { rev, at, base: mine }); this.#save(); break; } catch (error) { if (error.code !== 'behind' || turn >= 3) throw error; }
      }
      this.#say('idle'); return true;
    } catch (error) { const code = error.code ?? 'broken'; if (code === 'out') { this.#out(); return false; } this.trouble = code; this.#say('trouble'); throw error; }
  }

  /** From now on by itself: once soon, then every few minutes, and whenever the page is put away. */
  start() {
    const quiet = () => { if (this.kept.on) this.sync().catch(() => {}); };
    setTimeout(quiet, 1500); setInterval(quiet, EVERY); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') quiet(); });
  }
}
