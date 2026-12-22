// What happened at one point, kept in order of age, and the relief it leaves,
// kept apart by scale: whatever comes later clears the ground of its own size
// and finer, and lies on the rest. Craters count scales the same way.
const WIDEST = 0.088;                             // radians across the middle of scale 0; each next one is half as wide

export class Pile {
  constructor(scales, room = 64) {
    this.room = room; this.count = 0; this.top = new Float64Array(scales);
    this.order = new Int32Array(room); this.rank = new Int32Array(room);
    this.when = new Float64Array(room); this.cut = new Float64Array(room); this.high = new Float64Array(room);
  }

  rankOf(size) { return Math.min(this.top.length - 1, Math.max(0, Math.round(Math.log2(WIDEST / size)))); }

  // `when` runs from 1, the oldest, to 0; `cut` is the share of older relief
  // cleared. Returns the event's number.
  put(rank, when, cut, high) {
    const m = this.count; if (m === this.room) return m - 1;
    const order = this.order, all = this.when; let k = m; while (k > 0 && all[order[k - 1]] < when) { order[k] = order[k - 1]; k--; }
    order[k] = m; this.rank[m] = rank; all[m] = when; this.cut[m] = cut; this.high[m] = high; this.count = m + 1; return m;
  }

  lay(e) {
    const top = this.top, keep = 1 - this.cut[e], rank = this.rank[e];
    if (keep < 1) for (let k = rank > 0 ? rank - 1 : 0; k < top.length; k++) top[k] *= keep;
    top[rank] += this.high[e];
  }
}
