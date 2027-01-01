// The cloud save, as the game keeps it: signs in and out, and sees to it that what is written down here and what
// is kept for the account come to the same, for each of the games that are kept side by side. A player who has
// not signed in never causes a single request.
import { SLOTS, Saves } from '../saves.js';
import { ACCOUNT_KEYS, ALONE, KEPT, outline } from './keys.js';
import { inward, merge, outward } from './merge.js';

const KEY = 'deepspace.account.v1', EVERY = 4 * 60e3, FORMAT = 1;
const read = (store, key) => { try { return JSON.parse(store?.getItem(key)) ?? null; } catch { return null; } };
const fingerprint = (data) => JSON.stringify(data);

async function through(stream, bytes) { const out = new Response(new Blob([bytes]).stream().pipeThrough(stream)); return new Uint8Array(await out.arrayBuffer()); }
export async function pack(data) { const bytes = await through(new CompressionStream('gzip'), new TextEncoder().encode(JSON.stringify({ v: FORMAT, data }))); let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); }
export async function unpack(text) { const { v, data } = JSON.parse(new TextDecoder().decode(await through(new DecompressionStream('gzip'), Uint8Array.from(atob(text), (c) => c.charCodeAt(0))))); if (v !== FORMAT) throw new Failure('newer'); return data; }
export class Failure extends Error { constructor(code, wait = 0) { super(code); this.code = code; this.wait = wait; } }

export class Account {
  /** taken(slot): what is written down here was added to from another computer, and is to be read again. playing(slot): somebody is in the middle of it. */
  constructor({ store = globalThis.localStorage, fetch: ask = (...a) => fetch(...a), taken = () => {}, playing = () => false, changed = () => {}, now = () => Date.now() } = {}) {
    Object.assign(this, { store, ask, taken, playing, changed, now, saves: new Saves(store) }); this.state = 'idle'; this.met = false;
    // { on, id: whose what is here is, device, at, by, slots: { 1: { rev, base: what both had when they last agreed, gone: done away with here } } }
    const { rev = 0, base = null, ...kept } = read(store, KEY) ?? {}; this.kept = { on: false, id: null, at: null, by: {}, slots: { 1: { rev, base } }, ...kept }; this.kept.device ??= Math.random().toString(36).slice(2, 10);      // (of old there was the one)
  }
  #slot(n) { return this.kept.slots[n] ??= { rev: 0, base: null }; }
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
    const { kept } = this, other = kept.id && kept.id !== id; if (other) for (const n of SLOTS) { const { base } = this.#slot(n); kept.slots[n] = { rev: 0, base: null, makeRoom: !!base && fingerprint(this.here(n)) === fingerprint(base) }; }
    Object.assign(kept, { on: true, id }); this.#save(); this.changed();
  }
  #out() { this.kept.on = false; this.kept.by = {}; this.#save(); this.#say('idle'); }
  async logout() { await this.sync().catch(() => {}); await this.call('POST', 'logout', {}); this.#out(); }
  /** What is on this computer stays here. */
  async forget() { await this.call('DELETE', 'me', {}); Object.assign(this.kept, { id: null, at: null, slots: {} }); this.#out(); }

  // ---- what is kept --------------------------------------------------------------------------
  here(slot = 1) { const store = this.saves.of(slot); return outward(Object.fromEntries(ACCOUNT_KEYS.map((key) => [key, read(store, KEPT[key])]).filter(([, v]) => v !== null)), this.kept.device); }
  #take(slot, data) { const store = this.saves.of(slot), own = inward(data, this.kept.device); for (const key of ACCOUNT_KEYS) if (own[key] !== undefined) store.setItem(KEPT[key], JSON.stringify(own[key])); else store.removeItem(KEPT[key]); this.taken(slot); }
  /** One of the games is done away with, here and with the account. */
  drop(slot) {
    const store = this.saves.of(slot); for (const key of [...Object.values(KEPT), ...ALONE]) store.removeItem(key);
    const s = this.#slot(slot); this.kept.slots[slot] = { rev: s.rev, base: null, ...(s.rev && { gone: true }) }; this.#save(); if (this.on) this.sync().catch(() => {});
  }
  /** Something was written down here since both agreed. Where nobody has played yet there is nothing to send. */
  #moved(slot) { const s = this.#slot(slot); return !!s.gone || (s.base ? fingerprint(this.here(slot)) !== fingerprint(s.base) : !!outline(this.saves.of(slot))); }

  /** Both come to the same. One at a time; whoever asks meanwhile waits for the one that runs. */
  sync() { return this.running ??= this.#sync().finally(() => { this.running = null; }); }
  async #sync() {
    const { kept } = this; if (!kept.on) return false; if (this.met && !SLOTS.some((n) => this.#moved(n))) { if (this.state !== 'idle') this.#say('idle'); return false; }
    this.#say('busy');
    try {
      const { saves: there } = this.met ? { saves: null } : await this.call('GET', 'saves'); for (const n of SLOTS) await this.#level(n, there);
      this.met = true; kept.at = this.now(); this.#save(); this.#say('idle'); return true;
    } catch (error) { const code = error.code ?? 'broken'; if (code === 'out') { this.#out(); return false; } this.trouble = code; this.#say('trouble'); throw error; }
  }
  /** One of the games. there: { slot: { rev } } of all that the account has, or null where that was not asked. */
  async #level(n, there) {
    const s = this.#slot(n), path = `save?slot=${n}`, settle = (more) => { Object.assign(s, more); this.#save(); };
    // (what belongs to somebody else makes room, unless nothing at all is kept for who has come)
    if (s.makeRoom && there && !there[n]) { if (Object.keys(there).length) this.#take(n, {}); settle({ makeRoom: false }); }
    if (s.gone) {
      // (gone on with on another computer in the meantime, it stays)
      try { settle({ rev: (await this.call('DELETE', `${path}&rev=${s.rev}`)).rev, gone: false }); } catch (error) { if (error.code !== 'behind') throw error; settle({ rev: 0, gone: false }); }
    }
    for (let turn = 0; ; turn++) {
      if (turn || (there && (there[n]?.rev ?? 0) !== s.rev) || (!there && !s.rev && !s.base)) {
        const { rev, data } = await this.call('GET', path);
        if (rev !== s.rev) {
          const mine = this.here(n), theirs = data ? await unpack(data) : null;
          if (theirs) { const both = s.makeRoom ? theirs : merge(s.base, mine, theirs); if (fingerprint(both) !== fingerprint(mine)) this.#take(n, both); settle({ rev, base: theirs, makeRoom: false }); }
          // (done away with on another computer, and nothing was done here since)
          else { if (s.base && !this.playing(n) && fingerprint(mine) === fingerprint(s.base)) this.#take(n, {}); settle({ rev, base: null }); }
        }
      }
      if (!this.#moved(n)) return; const mine = this.here(n);
      try { settle({ rev: (await this.call('PUT', `${path}&rev=${s.rev}`, await pack(mine), true)).rev, base: mine }); return; } catch (error) { if (error.code !== 'behind' || turn >= 3) throw error; }
    }
  }

  /** From now on by itself: once soon, then every few minutes, and whenever the page is put away. */
  start() {
    const quiet = () => { if (this.kept.on) this.sync().catch(() => {}); };
    setTimeout(quiet, 1500); setInterval(quiet, EVERY); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') quiet(); });
  }
}
