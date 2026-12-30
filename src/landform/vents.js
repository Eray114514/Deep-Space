// Where melt broke through on a world of lava, as one sees it from space: a hollow whose roof fell in,
// with new lava on its floor; about it flow upon flow run out into fingers, each later one shorter and
// darker than the last; and round some a ring of what they threw out. A few are great, most are small,
// and most of the small lie about the great.
import { Nearby, turned } from './bed.js';
import { F, bitten, flank } from './flank.js';
import { grain } from './grain.js';
import { admit, around, clamp, lower, mix, smooth, unit } from './shape.js';
import { ACROSS, ALONG } from './strip.js';
import { hash3 } from './lattice.js';
import { makeRng } from '../rng.js';

const WIDE = 9, PIT = 10, DEEP = 11, LEVEL = 12, KEY = 13, FIRE = 14, OLD = 15, RING = 16, LEAN = 17, STRIDE = 18;
const TAU = Math.PI * 2, LAYERS = 3, FAR = [1, 0.70, 0.44], AGED = [0.52, 0.26, 0.05];

export class Vents {
  // `heightAt` gives the country before any of them, `fire` the share that hold melt, `ashen` the share with a ring;
  // none opens under the `sea`.
  constructor({ seed, R, great = 7, small = 40, fire = 0.3, ashen = 0.4, sea = -1e9, heightAt }) {
    const rng = makeRng(seed + ':vents:1'), count = great + small, a = this.data = new Float64Array(count * STRIDE); this.R = R;
    for (let i = 0; i < count; i++) {
      const w = i * STRIDE, first = i < great, wide = first ? 0.13 + 0.16 * rng() : 0.03 + 0.08 * rng() ** 1.7; let p;
      if (!first && great && rng() < 0.6) { const h = Math.floor(rng() * great) * STRIDE, t = rng() * TAU, d = a[h + WIDE] * (0.35 + 0.9 * rng()), q = (n) => a[h + n] + d * (Math.cos(t) * a[h + ALONG + n] + Math.sin(t) * a[h + ACROSS + n]), X = q(0), Y = q(1), Z = q(2), m = 1 / Math.hypot(X, Y, Z); p = { x: X * m, y: Y * m, z: Z * m }; }
      for (let k = 0; k < 9 && (!p || heightAt(p.x, p.y, p.z) < sea + 260); k++) { const y = 2 * rng() - 1, t = rng() * TAU, r = Math.sqrt(1 - y * y); p = { x: r * Math.cos(t), y, z: r * Math.sin(t) }; }
      a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; turned(a, w + ALONG, p, rng()); a[w + WIDE] = wide;
      a[w + PIT] = clamp(wide * (first ? 0.07 + 0.10 * rng() : 0.10 + 0.13 * rng()), 2400 / R, 62000 / R); a[w + DEEP] = clamp(a[w + PIT] * R * (0.04 + 0.07 * rng()), 220, 2100); a[w + LEVEL] = Math.max(sea + 40, heightAt(p.x, p.y, p.z) - a[w + DEEP]);
      a[w + KEY] = Math.floor(rng() * 1e9); a[w + FIRE] = rng() < fire ? 0.4 + 0.6 * rng() : 0; a[w + OLD] = a[w + FIRE] ? 0.3 * rng() : rng(); a[w + RING] = rng() < ashen ? 0.45 + 0.55 * rng() : 0; a[w + LEAN] = rng();
    }
    this.near = new Nearby({ n: 16, count, touches: (i, c, far) => { const w = i * STRIDE; return Math.hypot(a[w] - c.x, a[w + 1] - c.y, a[w + 2] - c.z) < 1.3 * a[w + WIDE] + far; } });
    this.age = 1; this.cover = this.high = this.down = this.ground = this.fire = this.ash = this.sheer = this.u = this.v = 0;
  }

  // What they made of a place whose cell is in `at`. The ground stood `base` metres high there. In `age`
  // how old its lava is and in `cover` how far it is theirs; in `high` how thick, metres; in `ground` how high
  // the ground stands since, and in `down` how far it has sunk; `fire` is the melt on the floor, whose place in
  // metres is (u, v); `ash` the ring.
  find(x, y, z, at, see, colour, base) {
    const { data: a, near, R } = this; this.age = 1; this.cover = this.high = this.down = this.fire = this.ash = this.sheer = 0; this.ground = base; near.find(at);
    for (let n = 0; n < near.count; n++) {
      const w = near.list[near.from + n] * STRIDE, dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], wide = a[w + WIDE], d2 = dx * dx + dy * dy + dz * dz; if (d2 >= 1.69 * wide * wide) continue;
      const u = dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2], v = dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2], d = Math.sqrt(u * u + v * v) + 1e-12, turn = around(u / d, v / d), pit = a[w + PIT], key = a[w + KEY], r = d / pit;
      this.spill(a, w, u / d, turn, d / wide, r, see, colour);
      if (colour && a[w + RING] > 0 && r < 7) { const at = 1.7 + 1.6 * unit(key, 7), t = (r * (1 + 0.16 * grain(turn * 8, 2.5, key + 9, 7) + 0.07 * grain(turn * 32, r, key + 10, 31)) - at) / (t0(r, at)); this.ash = Math.max(this.ash, a[w + RING] * Math.exp(-t * t) * (0.7 + 0.6 * grain(u / pit * 1.7, v / pit * 1.7, key + 12))); }
      const told = admit(2.2 / pit, see); if (told > 0 && r < 1.9) this.sink(a, w, u, v, turn, r, see, told, base);
    }
  }

  // Flows in fingers, with fingers of their own.
  spill(a, w, lie, turn, q, r, see, colour) {
    const wide = a[w + WIDE], key = a[w + KEY], fine = admit(this.R / 5200, see), blur = Math.max(0.004, 0.6 / (see * wide)); if (!colour && !fine) return;
    const twist = turn + 0.045 * grain(q * 3.1, 0.5, key + 11) + 0.014 * grain(q * 11, 1.5, key + 12), few = admit(5 / wide, see), some = admit(22 / wide, see), old = a[w + OLD], lean = 1 + 0.34 * lie;
    for (let k = 0; k < LAYERS; k++) {
      const own = hash3(key, k, 517), far = FAR[k] * (0.55 + 0.45 * unit(own)) * lean; if (q > 1.9 * far) continue;
      let g = 0.60 + 0.52 * grain(twist * 8, q * 1.3 + k, key + 20 + k, 7); if (few) g += few * 0.40 * grain(twist * 32, q * 4.3 + k, key + 30 + k, 31); if (some) g += some * 0.21 * grain(twist * 128, q * 13 + k, key + 40 + k, 127);
      const edge = Math.min(1.28, far * g) - q; if (edge <= -blur) continue; const on = smooth(-blur, blur, edge);
      if (colour) { this.age = mix(this.age, mix(AGED[k] * (0.7 + 0.6 * unit(own, 9)), 0.92, old * old), on); this.cover = Math.max(this.cover, on * (1 - 0.7 * old)); }
      if (fine) { const thick = 22 + 46 * unit(own, 18); this.high += fine * thick * smooth(0, 5 * thick / (wide * this.R), edge); }
    }
  }

  sink(a, w, u, v, turn, r, see, told, base) {
    const { R } = this, pit = a[w + PIT] * R, deep = a[w + DEEP], key = a[w + KEY], long = 1.55 * deep, loop = TAU * 0.92 * pit / long, run = turn * loop, lens = see * long / R;
    // (no circle: it fell in piece by piece, and the last piece to one side)
    const c = unit(key, 11) * TAU, e = 0.45 + 0.45 * unit(key, 3), s = 0.42 + 0.3 * unit(key, 17), bu = u * R / pit - e * Math.cos(c), bv = v * R / pit - e * Math.sin(c), rim = 0.86 + 0.20 * grain(turn * 8, 0.5, key, 7) + 0.09 * grain(turn * 32, 1.5, key + 1, 31) + 0.012 * grain(turn * 128, 2.5, key + 2, 127), one = rim - r, two = s * (1 + 0.25 * grain(bu * 1.7, bv * 1.7, key + 2)) - Math.sqrt(bu * bu + bv * bv);
    const k = clamp(0.5 + (one - two) / 0.24), whole = mix(two, one, k) + 0.12 * k * (1 - k); let into = whole * pit; if (into > -0.8 * long) into += told * long * bitten(run, key + 3, lens, loop) * smooth(-0.35, 0.45, grain(turn * 8, 6.5, key + 4, 7)); if (into <= 0) return;
    const t = 1 - into / long; let down = 1, rise = 0; if (t > 0) { flank(run, t, key + 3, lens, loop, 1.6); down = 1 - (t < 0.5 ? 0.72 * t * t + 0.24 * t : 0.30 + 1.4 * (t - 0.5)); rise = F.rise * Math.min(long, 0.8 * deep); }
    const ground = mix(base, lower(base, a[w + LEVEL], 60), told * down) + told * rise; if (ground >= this.ground) return; this.ground = ground; this.down = told * down; this.sheer = told * smooth(0, 0.06, t) * (1 - smooth(0.97, 1, t)); this.fire = a[w + FIRE]; this.u = u * R; this.v = v * R; this.half = smooth(-0.04, 0.04, grain(u * R / pit * 1.1, v * R / pit * 1.1, key + 5) + 0.35 * grain(u * R / pit * 5, v * R / pit * 5, key + 6) - 0.1);
  }
}
const t0 = (r, at) => r < at ? 0.45 * at : 0.75 * at;
