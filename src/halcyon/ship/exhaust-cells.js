// The drives of HALCYON VII as machines: eighteen burning cells in each, three
// slits of six, that light one by one, answer the throttle, and go out.
//
// What a cell does now, the gas shows further down later on: `flow` keeps the
// last half second of every cell, newest first, and the shader looks up the
// moment at which the gas it is looking at left the slit.  A start is a front
// that runs down the plume, a shutdown a tail that comes off and flies away.
//
// No imports and no DOM: tools/exhausttest.js runs it as it is.
export const SIDES = 2, ROWS = 3, CELLS = 6;
export const COUNT = SIDES * ROWS * CELLS;          // cells of both drives
export const WIDTH = COUNT + SIDES * CELLS;         // and the mean of the three rows, per side and place
export const DEPTH = 64;                            // moments kept
export const RATE = 128;                            // of them in a second

const clamp01 = (x) => Math.min(1, Math.max(0, x));

/** Repeatable noise, 0..1. */
function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gas flow at a throttle: a cell that only idles keeps a short flame. */
export const flowAt = (thrust) => .12 + .88 * clamp01(thrust) ** .6;

export class DriveCells {
  /** pack, Store: how the history is kept, for a texture of half floats. */
  constructor(seed = 7, pack = (x) => x, Store = Float32Array) {
    this.pack = pack; this.rate = RATE;
    this.random = dice(seed);
    this.cells = Array.from({ length: COUNT }, (_, i) => {
      const place = i % CELLS, middle = Math.abs(place - 2.5) / 2.5;
      return { place, row: Math.floor(i / CELLS) % ROWS, side: Math.floor(i / (CELLS * ROWS)), middle,
        trim: .94 + .12 * this.random(), beat: this.random() * 100, haste: .8 + .45 * this.random() };
    });
    // flow, how white it burns, spark, spare: per cell and moment
    this.flow = new Store(WIDTH * DEPTH * 4);
    this.row = new Float32Array(WIDTH * 4);
    this.reset();
  }

  /** Cold and dark. */
  reset() {
    this.flow.fill(0);
    this.lit = false; this.time = 0; this.behind = 0; this.before = 0;
    this.metal = 0; this.mean = 0; this.glow = 0; this.spark = 0; this.rich = 0;
    for (const c of this.cells) Object.assign(c, { on: false, at: 0, level: 0, kick: 0, rich: 0, spark: 0, cough: 0, coughs: 0, next: 0 });
  }

  /** Burning, as after a long while at this throttle. */
  settle(thrust) {
    this.reset();
    this.lit = true; this.before = thrust;
    for (const c of this.cells) c.on = true;
    for (let i = 0; i < 90; i++) this.#moment(thrust, 1 / RATE);
    this.metal = this.#warmth(thrust);
  }

  #warmth(thrust) { return .30 + .70 * clamp01(thrust) ** .65; }

  /** lit: whether the drive runs at all.  thrust: 0 idle .. 1 full boost. */
  step(dt, lit, thrust) {
    dt = Math.min(Math.max(0, dt), .5);
    if (lit !== this.lit) {
      this.lit = lit;
      const r = this.random;
      for (const c of this.cells) {
        // It takes from the middle outward, and dies unevenly.
        c.at = this.time + (lit ? .16 + .34 * c.middle * r() + .20 * r() : .20 * r());
        c.next = this.time + .03 + .10 * r();
        c.coughs = lit ? (r() < .22 ? 1 : 0) : (r() < .5 ? 1 + Math.floor(2 * r()) : 0);
        c.cough = c.at + .07 + .16 * r();
      }
    }
    this.behind += dt * RATE;
    while (this.behind >= 1) { this.behind -= 1; this.#moment(thrust, 1 / RATE); }
    // Metal takes seconds to heat, and minutes to be cold: it sheds most while it is bright.
    const want = this.lit && this.mean > .02 ? this.#warmth(thrust) : 0;
    const rate = want > this.metal ? .55 : .10 + .42 * this.metal * this.metal;
    this.metal += (want - this.metal) * (1 - Math.exp(-dt * rate));
  }

  #moment(thrust, dt) {
    const { row, cells, random, pack } = this;
    this.time += dt;
    row.fill(0);
    const want = flowAt(thrust), rise = Math.max(0, want - flowAt(this.before));
    this.before = thrust;
    let mean = 0, glow = 0, sparks = 0, rich = 0;
    for (let i = 0; i < COUNT; i++) {
      const c = cells[i];
      c.spark *= Math.exp(-dt / .022);
      if (this.lit && !c.on) {
        // the igniters tick over the cold slit until the gas takes
        if (this.time >= c.next) { c.spark = .5 + .5 * random(); c.next = this.time + .035 + .09 * random(); }
        if (this.time >= c.at) { c.on = true; c.kick = 1; c.rich = 1; c.spark = 1; }
      } else if (!this.lit && c.on && this.time >= c.at) c.on = false;
      if (this.lit && c.on && c.coughs && this.time >= c.cough) { c.coughs--; c.on = false; c.at = this.time + .05 + .07 * random(); c.next = c.at; }
      // more throttle throws the pressure up before it settles
      if (c.on) c.kick = Math.min(1, c.kick + rise * 1.9 * c.haste);
      c.kick *= Math.exp(-dt / .13); c.rich *= Math.exp(-dt / .16);
      let target = c.on ? want * c.trim * (1 + .75 * c.kick) : 0;
      if (!this.lit && !c.on && c.coughs && this.time >= c.cough) {
        // what is left in the feed burns off in a puff or two
        c.level = Math.max(c.level, .10 + .16 * random()); c.rich = .8; c.spark = .4;
        c.coughs--; c.cough = this.time + .06 + .16 * random();
      }
      const lag = target > c.level ? .035 / c.haste : c.on ? .085 / c.haste : .045 + .03 * c.trim;
      c.level += (target - c.level) * (1 - Math.exp(-dt / lag));
      // An even burn has a fine tremor; a starved one flutters.
      const t = this.time * 40 + c.beat, starved = 1 - Math.min(1, c.level / .34);
      const tremor = Math.sin(t) * Math.sin(t * .37 + 2) * .6 + Math.sin(t * 2.3 + c.beat) * .4;
      const level = Math.max(0, c.level * (1 + tremor * (.035 + .13 * starved)));
      const o = i * 4;
      row[o] = level; row[o + 1] = c.rich; row[o + 2] = c.spark;
      const m = (COUNT + c.side * CELLS + c.place) * 4;
      row[m] += level / ROWS; row[m + 1] += c.rich / ROWS; row[m + 2] += c.spark / ROWS;
      mean += level; glow += Math.min(1.4, level) ** .7; sparks += c.spark; rich += c.rich * level;
    }
    this.flow.copyWithin(WIDTH * 4, 0, WIDTH * 4 * (DEPTH - 1));
    for (let i = 0; i < row.length; i++) this.flow[i] = pack(row[i]);
    this.mean = mean / COUNT; this.glow = glow / COUNT; this.spark = sparks / COUNT; this.rich = mean > 1e-4 ? rich / mean : 0;
  }
}
