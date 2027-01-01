// The maps of worlds, for whoever wants to show one. The graphics card draws those of worlds with
// rivers (chart-card.js), and threads of their own fill in the rest; here
// they are asked for, kept for the worlds last looked at, and forgotten.
import { faceSheet } from './chart-card.js';
import { compass, rowsOf } from './chart-tiles.js';
import { lookOf } from './land-look.js';

const KEPT = 48, HELD = 3, IDLE = 45_000;
// One thread, and up to four more where there are cores to spare, for what is waited for.
const HANDS = 1 + Math.min(4, Math.max(0, Math.floor(((globalThis.navigator?.hardwareConcurrency ?? 4) - 4) / 2)));
export const SMALL = 48, FULL = 256, FINEST = 1024;       // pixels along a face: a whole system at once, one world from near, and as the card draws it

const lowestOf = (heights) => { let least = Infinity; for (const h of heights) if (h < least) least = h; return least; };
const highestOf = (list) => list.reduce((most, { height }) => { for (const h of height) if (h > most) most = h; return most; }, 0);

export class Charts {
  // card: a ChartCard, where there is one
  constructor(card = null) { this.card = card; this.worlds = new Map(); this.hands = []; this.serial = 0; this.stamp = 0; this.turn = 0; }

  /** The map of a world, begun if it is new. `source` is the planet, or gives it once it is to
      be had. { faces, n, serial, sheet, found } fill in later; `fine` asks for all of its detail.
      calm: nobody is waiting for it, and one thread will do. */
  of(key, source, fine = true, calm = false) {
    let chart = this.worlds.get(key);
    if (chart) this.worlds.delete(key);
    else chart = { key, faces: null, n: 0, serial: 0, sheet: null, found: null, highest: 0, lowest: 0, asked: 0, bare: false };
    this.worlds.set(key, chart); chart.source = source;
    if (this.worlds.size > KEPT) this.worlds.delete(this.worlds.keys().next().value);
    const n = fine ? FULL : SMALL;
    if (chart.asked >= n || chart.bare) return chart;
    if (fine && this.#drawn(chart)) {
      chart.asked = n; if (!chart.n && this.#hold(chart, this.#hand(0))) this.hands[0].worker.postMessage({ kind: 'faces', key, sizes: [SMALL], sides: [0, 1, 2, 3, 4, 5] });
      this.#cast(chart); return chart;
    }
    // a system's worlds are shared out among the threads, and so are the sides of the one that is looked at
    const parts = fine && !calm ? HANDS : 1, first = fine ? 0 : this.turn++ % HANDS;
    for (let k = 0; k < parts; k++) if (!this.#hold(chart, this.#hand(first + k))) return chart;
    if (parts > 1) this.#stop(chart);
    for (let k = 0; k < parts; k++) this.hands[first + k].worker.postMessage({ kind: 'faces', key, sizes: chart.n ? [n] : fine ? [SMALL, FULL] : [SMALL], sides: [0, 1, 2, 3, 4, 5].filter((f) => f % parts === k) });
    chart.asked = n; return chart;
  }

  // The planet of a map that the card can draw, if it can
  #drawn(chart) {
    if (!this.card || chart.plain) return null;
    const planet = typeof chart.source === 'function' ? chart.source() : chart.source; return planet && this.card.takes(planet) ? planet : null;
  }

  // All six sides of a world by the card, coarse and then fine
  async #cast(chart) {
    for (const n of [FULL, FINEST]) {
      if (chart.n >= n) continue; const sides = [], on = () => this.worlds.get(chart.key) === chart;
      for (let k = 0; k < 6; k++) {
        const planet = this.#drawn(chart), made = planet && await this.card.draw(planet, faceSheet(k, n), on);
        if (!made) { if (on()) { chart.plain = true; if (chart.n < FULL) chart.asked = 0; } return; }
        sides.push({ n, ...made });
      }
      this.#cover(chart, sides, n);
    }
  }

  #cover(chart, sides, n) {
    chart.faces = sides; chart.n = n; chart.serial = ++this.stamp; chart.highest = highestOf(sides); chart.lowest = Math.min(...sides.map((f) => lowestOf(f.height)));
  }

  // One is looked at in one place at a time: what another world was still waiting for is given up.
  #stop(but) {
    let any = false; for (const other of this.worlds.values()) if (other !== but && other.wanted) { other.wanted = null; any = true; }
    if (any) { this.serial++; for (const { worker } of this.hands) worker.postMessage({ kind: 'sheet', key: but.key, serial: this.serial, sizes: [] }); }
  }

  /** What there is where one stands, told later: then({ falls, place, run }); run only when it is asked for. One question at a time. */
  ask(key, planet, { x, y, z }, then, run = false) {
    if (this.asking?.key && performance.now() - this.asking.at < 8000) return false;
    const chart = this.worlds.get(key) ?? this.of(key, planet, false); chart.source = planet; const { used } = this, hand = this.#hand(0); this.used = used ?? 0;
    if (!this.#hold(chart, hand)) return false;
    this.asking = { key, then, at: performance.now() }; hand.worker.postMessage({ kind: 'here', key, dir: { x, y, z }, run }); return true;
  }

  /** A slower question of the country, told later: 'around' a place, 'ahead' of a ship (around.js), or what to 'mend' of old marks (falls.js). One of each at a time. */
  seek(kind, key, planet, question, then) {
    const out = this.seeking ??= {}, now = performance.now(); if (out[kind] && now - out[kind].at < 30_000) return false;
    const chart = this.worlds.get(key) ?? this.of(key, planet, false); chart.source = planet; const hand = this.#hand(0);
    if (!this.#hold(chart, hand)) return false;
    out[kind] = { key, then, at: now }; hand.worker.postMessage({ ...question, kind, key }); return true;
  }

  /** The places worth a mark on a world, once: chart.found. keep: those already marked. */
  survey(chart, keep, most) {
    if (chart.found || chart.surveying || chart.bare || !this.#hold(chart, this.#hand(0))) return;
    chart.surveying = true; this.hands[0].worker.postMessage({ kind: 'survey', key: chart.key, keep, most });
  }

  /** A finer sheet round a place, `span` radians wide. Nothing is asked while the last one will do.
      tall: its height to its width. frame: { east, north } where it is not to lie north up.
      wide: how many pixels across the card is to draw it. */
  look(chart, centre, span, sizes = [96, 224, 448], { tall = 1, frame = null, wide: across = 1536 } = {}) {
    const near = (s) => s && s.tall === tall && (!frame || s.frame.east.x * frame.east.x + s.frame.east.y * frame.east.y + s.frame.east.z * frame.east.z > 0.985) && s.span < span * 1.9 && s.span > span * 0.9
      && Math.acos(Math.min(1, s.centre.x * centre.x + s.centre.y * centre.y + s.centre.z * centre.z)) < ((s.span - span) * 0.5 + span * 0.12) * (tall < 1 ? 0.7 : 1);
    if (!chart.faces || near(chart.wanted)) return;
    const planet = this.#drawn(chart);
    if (!planet) for (let k = 0; k < HANDS; k++) if (!this.#hold(chart, this.#hand(k))) return;
    const c = { x: centre.x, y: centre.y, z: centre.z }, wide = Math.min(1.5, span * 1.35);
    chart.wanted = { centre: c, span: wide, tall, frame: frame ?? compass(c) }; this.bands = new Map(); this.serial++;
    for (const other of this.worlds.values()) if (other !== chart) other.wanted = null;
    if (planet) { this.#sheet(chart, planet, across); return; }
    this.hands.forEach(({ worker }, part) => worker.postMessage({ kind: 'sheet', key: chart.key, serial: this.serial, centre: c, span: wide, sizes, part, parts: HANDS, tall, frame: chart.wanted.frame }));
  }

  async #sheet(chart, planet, across) {
    const { wanted } = chart, { serial } = this, on = () => this.serial === serial && chart.wanted === wanted, a = (v) => [v.x, v.y, v.z], { east, north } = wanted.frame;
    for (const n of [across / 4, across].map((v) => 8 * Math.round(v / 8))) {
      const rows = rowsOf(n, wanted.tall), made = await this.card.draw(planet, { here: a(wanted.centre), east: a(east), north: a(north), half: Math.tan(wanted.span / 2), n, rows }, on);
      if (!made) { if (on()) { chart.wanted = null; chart.plain = true; } return; }
      const sheet = { ...wanted, n, rows, serial, ...made }; chart.sheet = Object.assign(sheet, { highest: highestOf([sheet]), lowest: lowestOf(sheet.height), stamp: ++this.stamp });
    }
  }

  #hand(k) {
    // Keep serving loaded charts. A missing hand leaves the map unclaimed
    // so the next request can start it after the connection returns.
    if (!this.hands[k] && globalThis.navigator?.onLine === false) return null;
    this.used = performance.now();
    // (what is asked of the place underfoot keeps one thread, and no more)
    this.watch ??= setInterval(() => { const now = performance.now(); if (now - this.used > IDLE) this.close(this.asking && now - this.asking.at < IDLE ? 1 : 0); }, 10_000);
    for (; this.hands.length <= k;) {
      const worker = new Worker(new URL('./chart-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => this.#take(data); worker.onerror = (e) => { console.warn('charts:', e.message); };
      this.hands.push({ worker, held: new Set() });
    }
    return this.hands[k];
  }

  // Sees to it that a thread has the world. False while there is none to give it, or no land on it.
  #hold(chart, hand) {
    if (!hand) return false;
    const { worker, held } = hand;
    if (held.has(chart.key)) { held.delete(chart.key); held.add(chart.key); return true; }
    const planet = typeof chart.source === 'function' ? chart.source() : chart.source;
    if (!planet) return false;
    if (planet.isGasGiant || !planet.createGridSnapshot) { chart.bare = true; return false; }
    chart.highest ||= planet.hAmp ?? 0;
    worker.postMessage({ kind: 'world', key: chart.key, snapshot: planet.createGridSnapshot(), look: lookOf(planet) }); held.add(chart.key);
    if (held.size > HELD) { const [oldest] = held; held.delete(oldest); worker.postMessage({ kind: 'forget', key: oldest }); }
    return true;
  }

  #take(data) {
    if (data.kind === 'here') { const { asking } = this; if (asking?.key === data.key) { this.asking = { at: asking.at, key: null }; asking.then(data); } return; }
    this.used = performance.now();
    if (data.kind === 'around' || data.kind === 'ahead' || data.kind === 'mend') { const asked = this.seeking?.[data.kind]; if (asked) { this.seeking[data.kind] = null; if (asked.key === data.key) asked.then(data.found); } return; }
    const chart = this.worlds.get(data.key); if (!chart) return;
    if (data.kind === 'faces' && data.n > chart.n) {
      // (its sides come from several threads, and one may be at the finer map while another is not)
      const { n } = data, sides = (chart.sides ??= {})[n] ??= []; sides[data.side] = data.face;
      if (Object.keys(sides).length === 6) { delete chart.sides[n]; this.#cover(chart, sides, n); }
    }
    if (data.kind === 'sheet') this.#join(chart, data);
    if (data.kind === 'survey') chart.found = data.found;
    if (data.kind === 'failed') console.warn('charts:', data.what, chart.key, data.why);
  }

  // A sheet comes in bands, one from each thread.
  #join(chart, { n, serial, from, height, colour }) {
    if (serial !== this.serial || !chart.wanted) return;
    const rows = rowsOf(n, chart.wanted.tall), whole = this.bands.get(n) ?? { ...chart.wanted, n, rows, serial, height: new Float32Array(n * rows), colour: new Uint8Array(4 * n * rows), missing: HANDS };
    this.bands.set(n, whole); whole.height.set(height, from * n); whole.colour.set(colour, 4 * from * n);
    if (--whole.missing) return;
    this.bands.delete(n); if (chart.sheet?.serial === serial && chart.sheet.n > n) return;
    chart.sheet = Object.assign(whole, { highest: highestOf([whole]), lowest: lowestOf(whole.height), stamp: ++this.stamp });
  }

  /** Let the threads go. What they have made stays. */
  close(keep = 0) {
    if (!keep) { clearInterval(this.watch); this.watch = null; this.asking = this.seeking = null; }
    for (const { worker } of this.hands.splice(keep)) worker.terminate();
    for (const c of this.worlds.values()) { c.asked = c.n; c.sides = null; if (!c.found) c.surveying = false; c.wanted = null; }
  }
}
