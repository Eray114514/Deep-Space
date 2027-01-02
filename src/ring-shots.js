// What the ship's gun does to the rocks of a ring (src/ship-cannon.js fires it, ring-wreck.js
// shows what flies off). Only numbers go in and out. Places are in the ship's own place in the
// ring, as in ring-strikes.js: x outward from the planet, z the way round, both from the ship,
// and y along the ring's pole, from the ring.
import { rockForm, rockGap } from './ring-rock-form.js';

export const HEFT = .35;             // metres about its path that a slug takes with it
const LEAST = .3;                    // what is smaller is not worth a slug
const FEELERS = 1.5;                 // rocks larger than this are met by their shape
const LARGEST_PIECE = 5.6;           // (ring-strikes.js feels a piece as a ball up to here)
const SOLID = .9;                    // pieces from this radius on can be struck again
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const long = (a) => Math.hypot(a[0], a[1], a[2]);

/** How many slugs a rock takes: a small one bursts at the first, a mountain wants half a minute. */
export const slugsFor = (radius) => Math.max(1, Math.ceil((radius / 1.5) ** 1.15));

export function lots(seed) {
  let s = seed | 0;
  return () => { s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const anyWay = (rand) => { const z = 2 * rand() - 1, a = 6.2831853 * rand(), s = Math.sqrt(1 - z * z); return [s * Math.cos(a), z, s * Math.sin(a)]; };

/** The pieces that were shot off and are large enough to be met again. They drift, each its own way. */
export class LooseRocks {
  constructor() { this.list = []; this.time = 0; }

  // `place` is where the ship is in the ring's own frame: { x, y, z, angle }.
  add(pieces, place, rand) {
    const c = Math.cos(place.angle), s = Math.sin(place.angle);
    for (const p of pieces) {
      if (p.radius < SOLID) continue;
      this.list.push({
        radius: p.radius, life: p.life * .84, born: this.time, held: p.held ?? null, worn: 0, gone: false,
        from: [place.x + p.at[0] * c - p.at[2] * s, place.y + p.at[1], place.z + p.at[0] * s + p.at[2] * c],
        way: [p.velocity[0] * c - p.velocity[2] * s, p.velocity[1], p.velocity[0] * s + p.velocity[2] * c],
        words: Uint32Array.from({ length: 4 }, () => rand() * 4294967296),
      });
    }
  }

  update(dt) {
    this.time += dt;
    this.list = this.list.filter(p => !p.gone && this.time - p.born < p.life && (!p.held || p.held.still()));
    if (!this.list.length) this.time = 0;
  }

  /** Where they are now, told as RingRocks.near tells its rocks. */
  from(place, out = []) {
    const c = Math.cos(place.angle), s = Math.sin(place.angle);
    out.length = 0;
    for (const p of this.list) {
      if (p.gone) continue;
      const t = this.time - p.born, x = p.from[0] + p.way[0] * t - place.x, z = p.from[2] + p.way[2] * t - place.z;
      out.push({ radius: p.radius, x: x * c + z * s, y: p.from[1] + p.way[1] * t, z: z * c - x * s, words: p.words, loose: p });
    }
    return out;
  }

  /** It has come apart. */
  drop(piece) { piece.gone = true; piece.held?.drop(); }
}

export class RingShots {
  /** `worn` is what the rocks have taken already, kept together with the blows of the hull. */
  constructor(rocks, shapes, worn = new Map()) { this.rocks = rocks; this.shapes = shapes; this.worn = worn; this.found = []; }

  /**
   * The first thing on the way from `from` to `to`, or null: { rock, t, at, out }. `r` and `turn`
   * are the ship's, `wide` is how far about its path the slug reaches, `least` the smallest rock asked for.
   */
  meet({ r, turn, from, to, time, wide = HEFT, least = LEAST, loose = null }) {
    const way = [0, 1, 2].map(i => to[i] - from[i]), far = long(way);
    if (!(far > 0)) return null;
    const mid = [0, 1, 2].map(i => .5 * (from[i] + to[i]));
    this.rocks.near(r, mid[1], turn, .5 * far + wide, this.found, mid[0], mid[2], least);
    let first = null;
    const look = (rock) => {
      if (rock.radius < least) return;
      const t = this.#touch(rock, from, way, far, wide, time);
      if (t !== null && (!first || t < first.t)) first = { rock, t };
    };
    for (const rock of this.found) look(rock);
    if (loose) for (const rock of loose) look(rock);
    if (!first) return null;
    const { rock, t } = first, at = [0, 1, 2].map(i => from[i] + way[i] * t);
    return { rock, t, at, out: this.#face(rock, at, way.map(c => -c / far)), far: t * far };
  }

  // Where on the way the skin of a rock is reached, 0 to 1.
  #touch(rock, from, way, far, wide, time) {
    const o = [from[0] - rock.x, from[1] - rock.y, from[2] - rock.z], d = way.map(c => c / far);
    const ball = rock.radius < FEELERS || rock.loose, size = (ball ? rock.radius * .94 : rock.radius * 1.5) + wide;
    const b = dot(o, d), c = dot(o, o) - size * size, under = b * b - c;
    if (under < 0) return null;
    const root = Math.sqrt(under), near = -b - root, last = -b + root;
    if (last < 0 || near > far) return null;
    if (ball) return Math.max(0, near) / far;
    rock.form ??= rockForm(rock, time);
    const shape = this.shapes(rock.form.hull), p = [0, 0, 0];
    for (let s = Math.max(0, near), n = 0; n < 60 && s <= Math.min(far, last); n++) {
      for (let i = 0; i < 3; i++) p[i] = o[i] + d[i] * s;
      const gap = rockGap(rock.form, shape, p) - wide;
      if (gap <= .03) return s / far;
      s += Math.max(.12, gap * .7);
    }
    return null;
  }

  // Which way its face looks there.
  #face(rock, at, back) {
    const p = [at[0] - rock.x, at[1] - rock.y, at[2] - rock.z];
    let out = p.slice();
    if (rock.form && !rock.loose) {
      const shape = this.shapes(rock.form.hull), step = Math.max(.15, .03 * rock.radius), here = rockGap(rock.form, shape, p);
      out = [0, 1, 2].map(i => { const q = p.slice(); q[i] += step; return rockGap(rock.form, shape, q) - here; });
    }
    const n = long(out);
    if (!(n > 1e-6)) return back;
    out = out.map(c => c / n);
    return dot(out, back) > .05 ? out : back;
  }

  /** What one slug does there; the blow is told as RingStrikes tells its own, for RingWreck.follow. */
  strike({ rock, at, out }, place, time) {
    const { rocks, worn } = this, { radius, loose } = rock;
    const whole = loose ? rock : rocks.at(rock.level, rock.i, rock.j), id = loose ? null : rock.level + ':' + rocks.key(rock.i, rock.j);
    const harm = 1 / slugsFor(radius), before = loose ? loose.worn : worn.get(id) ?? 0, total = before + harm;
    const seed = whole.words[0] ^ whole.words[2], rand = lots(seed + Math.round(before * 99991));
    const broke = total > .999, kind = !broke ? 'chip' : radius < 2.6 || loose || radius > 11 ? 'shatter' : 'split';
    if (loose) loose.worn = total;
    else if (broke) { rocks.break(rock); worn.delete(id); } else worn.set(id, total);
    const y = place.y;
    const e = {
      kind, radius, mass: 0, harm, closing: broke ? kind === 'split' ? 26 : 48 + 11 * Math.sqrt(radius) : 46 + 26 * Math.sqrt(harm), energy: 0, seed: seed ^ Math.round(before * 4093),
      at: [at[0], at[1] - y, at[2]], centre: [rock.x, rock.y - y, rock.z], out, velocity: [0, 0, 0], push: [0, 0, 0],
      words: whole.words.slice(), lane: rocks.lane.slice(), pieces: [], worn: total, loose: loose ?? null,
      haze: Math.min(radius, 15),            // (a mountain may not fill the whole picture with its dust)
    };
    this.#pieces(e, rand);
    return e;
  }

  #pieces(e, rand) {
    const { kind, radius: r, out } = e, chip = kind === 'chip';
    const count = chip ? 2 + Math.floor(3 * rand()) : kind === 'split' ? 4 + Math.floor(3 * rand()) : Math.round(clamp(5 + 2.1 * r, 6, 26));
    const full = chip ? .0009 * (1 + 2 * e.harm) : kind === 'split' ? .80 : .50;
    const parts = Array.from({ length: count }, () => .25 + rand() ** (kind === 'split' ? 1 : 2.2)), sum = parts.reduce((a, b) => a + b, 0);
    // split it drifts apart slowly, so that one can go on with the pieces; burst it flies
    const burst = chip ? 11 : kind === 'split' ? 2.2 + .25 * r : 6 + 2.1 * Math.sqrt(r);
    for (const part of parts) {
      const radius = Math.min(chip ? .8 : Math.min(LARGEST_PIECE, r * .74), r * Math.cbrt(full * part / sum)), any = anyWay(rand);
      const lean = dot(any, out), off = chip ? any.map((c, i) => c + out[i] * (Math.abs(lean) - lean + .7)) : any;
      const go = burst * (.35 + 1.1 * rand()) * clamp(1.6 / Math.sqrt(Math.max(radius, .2)), .35, 1.6);
      e.pieces.push({
        radius, large: radius > .34, spin: (rand() - .5) * clamp(burst / radius, .15, 7), lot: rand(),
        at: (chip ? e.at : e.centre).map((c, i) => c + off[i] * (chip ? .3 : r * .55)), velocity: off.map(c => c * go),
      });
    }
  }
}
