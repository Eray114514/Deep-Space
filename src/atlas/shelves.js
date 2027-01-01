// Room on the canvas the wrist writes on. A piece that changes its size takes another place,
// and the place it leaves is given to the next that fits; when nothing fits, everything is
// laid out anew, which the next picture sees to (`full`).
const GAP = 4, STEP = 32;

export class Shelves {
  constructor(wide, high) { this.wide = wide; this.high = high; this.clear(); }

  clear() { this.x = this.y = this.h = 0; this.free = []; this.full = false; }

  /** A place at least w by h: { x, y, w, h }, or null when there is none left. */
  take(w, h) {
    // the one that wastes least of itself
    let best = -1; this.free.forEach((p, i) => { if (p.w >= w && p.h >= h && (best < 0 || p.w * p.h < this.free[best].w * this.free[best].h)) best = i; });
    if (best >= 0) return this.free.splice(best, 1)[0];
    w = Math.min(this.wide, Math.ceil(w / STEP) * STEP);
    if (this.x + w > this.wide) { this.x = 0; this.y += this.h + GAP; this.h = 0; }
    if (w > this.wide || this.y + h > this.high) { this.full = true; return null; }
    const place = { x: this.x, y: this.y, w, h }; this.x += w + GAP; this.h = Math.max(this.h, h); return place;
  }

  give(place) { this.free.push(place); }
}
