// The roll: every photograph that has been kept, in this browser and nowhere else. The full pictures stay
// on the disk; what is held in memory is what a page of them needs. Without a disk to write to (a private
// window), the roll lasts as long as the visit.
import { saves } from '../saves.js';

const NAME = 'deepspace.film', STORE = 'photos', THUMB = 720;
/** (those from before there were several are the first one's) */
const isOf = (slot) => (photo) => (photo.slot ?? 1) === slot;

const asked = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

/** A picture small enough to show many of. */
export async function thumbOf(source, width, height) {
  const k = Math.min(1, THUMB / width), c = document.createElement('canvas'); c.width = Math.round(width * k); c.height = Math.round(height * k);
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(source, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob(resolve, 'image/webp', .86));
}

export class Film {
  #db = null; #loose = new Map(); #next = -1; #asked = false;

  #open() {
    return this.#db ??= (async () => {
      const req = indexedDB.open(NAME, 1); req.onupgradeneeded = () => req.result.createObjectStore(STORE, { autoIncrement: true });
      const db = await asked(req); db.onclose = db.onversionchange = () => { db.close(); this.#db = null; }; return db;
    })().catch((error) => { this.#db = null; throw error; });
  }

  async #with(mode, work) {
    const db = await this.#open(), tx = db.transaction(STORE, mode), done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error); });
    const [out] = await Promise.all([work(tx.objectStore(STORE)), done]); return out;
  }

  /** Newest first: { id, thumb, width, height, fileName, view, at, world, place, hours, things, gained }. */
  async list() {
    const kept = await this.#with('readonly', async (store) => { const [ids, all] = await Promise.all([asked(store.getAllKeys()), asked(store.getAll())]); return all.map((p, i) => ({ ...p, id: ids[i] })); }).catch(() => []);
    return [...kept, ...[...this.#loose].map(([id, p]) => ({ ...p, id }))].filter(isOf(saves.active)).map(({ blob, ...p }) => ({ ...p, size: blob?.size ?? 0 })).reverse();
  }

  /** Keeps one: { blob, thumb, ... }. -> { id, kept }, kept false when there was no room for it and it only lasts for now. */
  async add(photo) {
    photo = { ...photo, slot: saves.active };
    if (!this.#asked) {
      // Ask that the roll be spared when the browser clears up. (Firefox would put the question to the player in mid-walk.)
      this.#asked = true; if (!/firefox/i.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => {});
    }
    try { return { id: await this.#with('readwrite', (store) => asked(store.add(photo))), kept: true }; }
    catch { const id = this.#next--; this.#loose.set(id, photo); return { id, kept: false }; }
  }

  /** The last that was taken in one of the games, small; null if there is none. */
  async last(slot) { const all = await this.#with('readonly', (store) => asked(store.getAll())).catch(() => []); return all.filter(isOf(slot)).at(-1)?.thumb ?? null; }
  /** All that were taken in one of the games. */
  async clear(slot) {
    for (const [id, p] of this.#loose) if (isOf(slot)(p)) this.#loose.delete(id);
    await this.#with('readwrite', async (store) => { const [ids, all] = await Promise.all([asked(store.getAllKeys()), asked(store.getAll())]); all.forEach((p, i) => { if (isOf(slot)(p)) store.delete(ids[i]); }); }).catch(() => {});
  }

  async original(id) { return id < 0 ? this.#loose.get(id)?.blob ?? null : (await this.#with('readonly', (store) => asked(store.get(id))))?.blob ?? null; }
  async remove(id) { if (id < 0) this.#loose.delete(id); else await this.#with('readwrite', (store) => asked(store.delete(id))); }
}

/** One roll for the whole game. */
export const film = new Film();

/** Hands a picture over to be saved as a file. */
export function saveAs(blob, fileName) {
  const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = fileName; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
