// The land where the wing comes down, as heights on a square of 33 by 33 round
// the place the feet touched. Asking the planet for one is dear, so it is asked
// a few times a frame, the coarse places first; what is not known yet lies
// between those that are.

const CELLS = 32, SIDE = CELLS + 1, FIRST = 16;

export class LandingGround {
  /** `ask(x, z)`: the height there, metres over the feet; `reach`: how far it goes each way; `toward`: where the wing is expected. */
  constructor(ask, reach, toward = [0, 0]) {
    this.ask = ask; this.reach = reach;
    this.high = new Float32Array(SIDE * SIDE);
    this.known = new Uint8Array(SIDE * SIDE);
    this.queue = [];
    const near = (k) => { const x = this.#at(k % SIDE) - toward[0], z = this.#at(k / SIDE | 0) - toward[1]; return x * x + z * z; };
    for (let step = FIRST; step >= 1; step /= 2) {
      const level = [];
      for (let j = 0; j < SIDE; j += step) for (let i = 0; i < SIDE; i += step) if (step === FIRST || i % (step * 2) || j % (step * 2)) level.push(j * SIDE + i);
      // (the last halving only where the cloth will be)
      const wanted = step === 1 ? level.filter((k) => near(k) < 30) : level;
      if (step < FIRST) this.queue.push(-step);
      this.queue.push(...wanted.sort((a, b) => near(a) - near(b)));
    }
    this.next = 0;
    this.on(9);
    this.#between(FIRST);
  }

  #at(i) { return (i / CELLS * 2 - 1) * this.reach; }

  /** Ask for `n` more. */
  on(n) {
    const { queue, high, known } = this;
    while (n > 0 && this.next < queue.length) {
      const k = queue[this.next++];
      if (k < 0) { this.#between(-k * 2); continue; }
      high[k] = this.ask(this.#at(k % SIDE), this.#at(k / SIDE | 0)); known[k] = 1; n--;
    }
  }

  // All places between those that are `step` apart.
  #between(step) {
    const { high, known } = this;
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      if (known[j * SIDE + i]) continue;
      const a = Math.min(CELLS - step, i - i % step), b = Math.min(CELLS - step, j - j % step), u = (i - a) / step, v = (j - b) / step, k = b * SIDE + a;
      high[j * SIDE + i] = (high[k] * (1 - u) + high[k + step] * u) * (1 - v) + (high[k + step * SIDE] * (1 - u) + high[k + step * SIDE + step] * u) * v;
    }
  }

  height(x, z) {
    const { high, reach } = this, a = Math.min(CELLS - .001, Math.max(0, (x / reach + 1) / 2 * CELLS)), b = Math.min(CELLS - .001, Math.max(0, (z / reach + 1) / 2 * CELLS));
    const i = a | 0, j = b | 0, u = a - i, v = b - j, k = j * SIDE + i;
    return (high[k] * (1 - u) + high[k + 1] * u) * (1 - v) + (high[k + SIDE] * (1 - u) + high[k + SIDE + 1] * u) * v;
  }
}

// The sea there: the same, but it moves, so all of it is asked again and again.
const WAVES = 6;
export class LandingSea {
  constructor(ask, reach) {
    this.ask = ask; this.reach = reach; this.next = 0;
    this.high = new Float32Array((WAVES + 1) ** 2).fill(ask(0, 0)); this.goal = this.high.slice();
  }

  on(n, dt = 1 / 60) {
    const { high, goal, reach } = this, all = goal.length;
    while (n-- > 0) { const k = this.next; this.next = (k + 13) % all; goal[k] = this.ask((k % (WAVES + 1) / WAVES * 2 - 1) * reach, ((k / (WAVES + 1) | 0) / WAVES * 2 - 1) * reach); }
    const e = 1 - Math.exp(-14 * dt); for (let k = 0; k < all; k++) high[k] += (goal[k] - high[k]) * e;
  }

  height(x, z) {
    const { high, reach } = this, W = WAVES + 1, a = Math.min(WAVES - .001, Math.max(0, (x / reach + 1) / 2 * WAVES)), b = Math.min(WAVES - .001, Math.max(0, (z / reach + 1) / 2 * WAVES));
    const i = a | 0, j = b | 0, u = a - i, v = b - j, k = j * W + i, s = u * u * (3 - 2 * u), q = v * v * (3 - 2 * v);
    return (high[k] * (1 - s) + high[k + 1] * s) * (1 - q) + (high[k + W] * (1 - s) + high[k + W + 1] * s) * q;
  }
}
