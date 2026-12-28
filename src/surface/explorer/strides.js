import { STRIDES, WAVES } from './stride-data.js';

// How people carry themselves on foot, from recordings of them: the hips, the
// back, the arms, and what a boot does between one place on the ground and the
// next. Where the boots come down is up to gait.js.
//
// A stride is a sum of a few waves, and begins as the left boot comes down.
// The right side does what the left does, half a stride later in a mirror.

const TAU = Math.PI * 2, N = 1 + WAVES * 2, COLUMNS = 35, STEPS = 16;
const { min, max } = Math, clamp = (x, a, b) => max(a, min(b, x));
// Hips (3), the turns of hips, chest and head (9), an arm (18: its collar bone
// and five directions), a leg (5: out, turned, and the knee's direction)
const MID = 12, ARM = 18, LEG = 5;
const FLIP = [-1, 1, 1, 1, -1, -1, 1, -1, -1, 1, -1, -1, 1, -1, -1, ...Array(5).fill([-1, 1, 1]).flat(), -1, -1, -1, 1, 1];

const whole = (list) => Float32Array.from(list, (x) => x / 1e4);
const read = (o) => { const waves = new Float32Array(COLUMNS * N); o.waves.forEach((w, k) => waves.set(whole(w), k * N)); return { ...o, waves, gone: whole(o.gone), high: whole(o.high), swing: whole(o.swing), stand: whole(o.stand) }; };
const ways = Object.fromEntries(Object.entries(STRIDES).map(([way, list]) => [way, list.map(read)]));
// How far down people go and what they do with their backs when they go low is
// their own affair: of that only the movement is taken
for (const o of ways.low) for (const k of [0, 1, 2, 3, 6, 9]) o.waves[k * N] = 0;

export class Strides {
  constructor() {
    this.waves = new Float32Array(COLUMNS * N);
    this.gone = new Float32Array(STEPS + 1); this.high = new Float32Array(STEPS + 1); this.swing = new Float32Array(STEPS + 1); this.stand = new Float32Array(STEPS + 1);
    this.step = .75; this.pace = 1.5;
    this.mid = new Float32Array(MID);
    this.arm = [new Float32Array(ARM), new Float32Array(ARM)];
    this.leg = [new Float32Array(LEG), new Float32Array(LEG)];
    this.set(0, 0, 0, 0);
  }

  /** As it is done at `speed`: `run`, `low` and `back` say how much of each it is. */
  set(speed, run, low, back) {
    const curves = ['waves', 'gone', 'high', 'swing', 'stand'];
    for (const c of curves) this[c].fill(0);
    this.step = this.pace = 0;
    const add = (o, w) => { if (w < 1e-4) return; for (const c of curves) { const to = this[c], from = o[c]; for (let k = 0; k < to.length; k++) to[k] += from[k] * w; } this.step += o.step * w; this.pace += o.pace * w; };
    // between the two that were nearest to this pace
    const among = (list, w) => { let k = 0; while (k < list.length - 2 && speed > list[k + 1].pace) k++; const a = list[k], b = list[k + 1]; if (!b) { add(a, w); return; } const u = clamp((speed - a.pace) / (b.pace - a.pace), 0, 1); add(a, w * (1 - u)); add(b, w * u); };
    const up = 1 - low, on = 1 - back;
    among(ways.walk, up * on * (1 - run)); among(ways.run, up * on * run); among(ways.low, low * on); among(ways.back, back);
  }

  /** Everything at a place in the stride, its movement `more` than was recorded. */
  at(phase, more = 1) {
    for (let i = 0; i < 2; i++) {
      const a = TAU * (phase + i * .5);
      for (let h = 1; h <= WAVES; h++) { _wave[h * 2 - 1] = Math.cos(a * h) * more; _wave[h * 2] = Math.sin(a * h) * more; }
      for (let k = i ? MID : 0; k < COLUMNS; k++) {
        const w = this.waves, at = k * N; let x = w[at];
        for (let n = 1; n < N; n++) x += w[at + n] * _wave[n];
        if (i) x *= FLIP[k];
        if (k < MID) this.mid[k] = x; else if (k < MID + ARM) this.arm[i][k - MID] = x; else this.leg[i][k - MID - ARM] = x;
      }
    }
    return this;
  }
  /** What column `k` of the middle is without its movement. */
  still(k) { return this.waves[k * N]; }

  /** One of the curves of a boot, nought to one through its time in the air, or on the ground. */
  curve(name, u) {
    const c = this[name], x = clamp(u, 0, 1) * STEPS, k = min(STEPS - 1, x | 0), t = x - k;
    const a = c[k], b = c[k + 1], z = k ? c[k - 1] : 2 * a - b, d = k < STEPS - 1 ? c[k + 2] : 2 * b - a, t2 = t * t, t3 = t2 * t;
    return .5 * (2 * a + (b - z) * t + (2 * z - 5 * a + 4 * b - d) * t2 + (3 * a - z - 3 * b + d) * t3);
  }
}
const _wave = new Float32Array(N);
