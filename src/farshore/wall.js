// The pictures that were sent to the port and hang there. Each keeps a copy of its own, so
// that what is thrown away of the roll does not come off the wall.
import { saves } from '../saves.js';

const KEY = 'deepspace.wall.v1', WIDE = 1440;

/** A picture as something that fits in a string: a JPEG of at most WIDE across. */
export async function small(blob, wide = WIDE) {
  const image = await createImageBitmap(blob), k = Math.min(1, wide / image.width), canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * k); canvas.height = Math.round(image.height * k); canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height); image.close();
  return canvas.toDataURL('image/jpeg', .86);
}

export class Wall {
  /** film: { original(id) } ; changed(): something hangs there now. */
  constructor({ film, changed = null }) {
    this.film = film; this.changed = changed;
    this.reload();
  }
  reload() { try { this.pictures = JSON.parse(saves.getItem(KEY)) ?? {}; } catch { this.pictures = {}; } }

  /** slot: 'falls' | 'dawn'. words: { kind, world, by } of what is written under it. */
  async hang(slot, id, words) {
    const blob = id && await this.film.original(id).catch(() => null); if (!blob) return false;
    this.pictures[slot] = { data: await small(blob), ...words };
    try { saves.setItem(KEY, JSON.stringify(this.pictures)); } catch { /* (it hangs there until the page is closed) */ }
    this.changed?.(); return true;
  }
}
