// The hull against the rocks of a ring: which one it meets, when, and what comes of it.
// Only numbers go in and out; what is seen and heard of it is ring-wreck.js and
// ring-encounter.js. Everything is in the ship's own place in the ring: x outward from the
// planet, y along the ring's pole, z the way round, with the ship at (0, y, 0). Metres,
// seconds and tonnes.
import { hullDistance } from './vegetation/ship-hull-shape.js';
import { rockForm, rockGap } from './ring-rock-form.js';

export const SHIP_MASS = 140;
const ICE = 1.05;                    // tonnes a cubic metre, with the hollows in it
const SHIP_REACH = 24;               // no part of the hull is farther from its middle
const FEELERS = 6;                   // rocks larger than this are felt with points of the hull
const LEAST = .34;                   // metres; what is smaller is grit
const LONGEST = 120;                 // metres of way that one frame looks through
const MOST = 5;                      // blows that one frame may deal
// Points of the skin that would touch a cliff first (ship-hull-shape.js).
const POINTS = [[0, -.4, -20.8], [-4.3, 0, -14], [4.3, 0, -14], [-10.3, .6, 4], [10.3, .6, 4], [-17.9, .5, 9], [17.9, .5, 9], [0, 3.9, -4], [0, -1.8, -4],
  [0, 4.1, 6], [0, -1.9, 8], [-6.6, 1.4, 20], [6.6, 1.4, 20]];

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

export const rockMass = (radius) => 4.18879 * .8 * ICE * radius ** 3;
// What it takes to break a rock right through, in joules for each kilogram of it: a small one
// is all of a piece, a large one is held together by its own size.
export const rockStrength = (radius) => 45 * (1 + (radius / 2.5) ** 1.35);

/** What a blow at `closing` metres a second does: how near it comes to breaking the rock, and how. */
export function verdict(radius, closing, worn = 0) {
  const mass = rockMass(radius), share = mass / (mass + SHIP_MASS);
  const harm = .5 * closing * closing * (1 - share) / rockStrength(radius);
  const total = harm + worn;
  const kind = total >= 1 ? (radius < 2.6 || total > 5 * radius ? 'shatter' : 'split') : harm > .07 ? 'chip' : 'graze';
  // Of the way it had against the rock, how much the ship loses: all that the rock is too heavy
  // to take up, and where the rock holds, a little is given back.
  const back = kind === 'shatter' ? -.42 : kind === 'split' ? -.12 : Math.min(.3, 26 / Math.max(1, closing));
  return { kind, harm, mass, share, slow: closing * share * (1 + back), energy: .5 * mass * (1 - share) * closing * closing * 1000 };
}

// A stream of numbers that a rock always gives alike.
function lots(seed) {
  let s = seed | 0;
  return () => { s = s + 0x6d2b79f5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export class RingStrikes {
  /** `rocks` is the RingRocks of the ring, `shapes` its forms (radius toward a direction), by number. */
  constructor(rocks, shapes) {
    this.rocks = rocks; this.shapes = shapes;
    this.worn = new Map();           // what a rock has taken without breaking
    this.events = [];
    this.push = [0, 0, 0]; this.shift = [0, 0, 0];
    this.found = []; this.grit = 0;
  }

  // Into the ship's frame and back: `m` holds, column by column, the ship's axes in the ring's.
  #inward(v, o) { const m = this.axes; o[0] = m[0] * v[0] + m[1] * v[1] + m[2] * v[2]; o[1] = m[3] * v[0] + m[4] * v[1] + m[5] * v[2]; o[2] = m[6] * v[0] + m[7] * v[1] + m[8] * v[2]; return o; }
  #outward(v, o) { const m = this.axes; const x = v[0], y = v[1], z = v[2]; o[0] = m[0] * x + m[3] * y + m[6] * z; o[1] = m[1] * x + m[4] * y + m[7] * z; o[2] = m[2] * x + m[5] * y + m[8] * z; return o; }

  // How far the hull is from a rock when the ship stands at `ship`, and which way out of the rock the ship lies.
  #clearance(rock, ship, out) {
    const c = [rock.x - ship[0], rock.y - ship[1], rock.z - ship[2]], inner = [0, 0, 0];
    if (rock.radius < FEELERS) {
      this.#inward(c, inner);
      const d = hullDistance(inner[0], inner[1], inner[2], inner) - rock.radius * .94;
      if (out) { this.#outward(inner, out); for (let i = 0; i < 3; i++) out[i] = -out[i]; }
      return d;
    }
    const far = len(c);
    if (far > SHIP_REACH + rock.radius * 1.5) return far - SHIP_REACH - rock.radius * 1.5 + 2;
    rock.form ??= rockForm(rock, this.time);
    const shape = this.shapes(rock.form.hull);
    let least = Infinity; const spot = [0, 0, 0], at = [0, 0, 0];
    for (const p of POINTS) {
      this.#outward(p, at); for (let i = 0; i < 3; i++) at[i] -= c[i];
      const d = rockGap(rock.form, shape, at);
      if (d < least) { least = d; spot[0] = at[0]; spot[1] = at[1]; spot[2] = at[2]; }
    }
    if (out) {
      const step = Math.max(.3, .03 * rock.radius);
      for (let i = 0; i < 3; i++) { const p = spot.slice(); p[i] += step; out[i] = rockGap(rock.form, shape, p) - least; }
      const n = len(out) || 1; for (let i = 0; i < 3; i++) out[i] /= n;
      out.spot = [spot[0] + rock.x, spot[1] + rock.y, spot[2] + rock.z];
    }
    return least * .8;               // (the slope of a rough shape is steeper than one)
  }

  /**
   * One frame. `r`, `y`, `turn` say where the ship is now, `moved` how it came there since the last
   * frame, `velocity` how fast it goes, `axes` how it lies (its x, y and z axis, nine numbers).
   * Leaves what happened in `events`, and in `push` and `shift` what that does to the ship.
   */
  sweep({ r, y, turn, moved, velocity, axes, dt, time, loose = null }) {
    const { rocks, events, push, shift, found } = this;
    events.length = 0; push.fill(0); shift.fill(0);
    if (!(dt > 0)) return events;
    this.axes = axes; this.time = time;
    let way = len(moved);
    if (way > 6000 * dt) return events;   // it was put somewhere else
    // (after a long frame only the end of the way is looked at, so that it is not followed by another)
    if (way > LONGEST) { moved = moved.map(v => v * LONGEST / way); way = LONGEST; }
    const velocityNow = velocity.slice(), middle = moved.map(v => -.5 * v);
    rocks.near(r, y + middle[1], turn, .5 * way + SHIP_REACH, found, middle[0], middle[2], LEAST);
    if (loose) found.push(...loose);      // (pieces that the gun has left about, ring-shots.js)
    const meets = [], ship = [0, 0, 0];
    for (const rock of found) {
      if (rock.radius < LEAST) continue;
      const size = SHIP_REACH + rock.radius * 1.5;
      // the part of the way on which they are near each other at all
      const cx = rock.x, cy = rock.y - y, cz = rock.z, along = way > 1e-6 ? (cx * moved[0] + cy * moved[1] + cz * moved[2]) / (way * way) + 1 : 1;
      const best = clamp(along, 0, 1), dx = cx - moved[0] * (best - 1), dy = cy - moved[1] * (best - 1), dz = cz - moved[2] * (best - 1);
      if (dx * dx + dy * dy + dz * dz > size * size) continue;
      const half = way > 1e-6 ? size / way : 1;
      let t = clamp(along - half, 0, 1); const end = clamp(along + half, 0, 1);
      for (let n = 0; n < 40; n++) {
        for (let i = 0; i < 3; i++) ship[i] = moved[i] * (t - 1);
        ship[1] += y;
        const d = this.#clearance(rock, ship, null);
        if (d <= .02) { meets.push({ t, rock }); break; }
        if (t >= end) break;
        t = Math.min(end, t + Math.max(d, .25) / Math.max(way, 1e-6));
      }
    }
    meets.sort((a, b) => a.t - b.t);
    let left = dt;
    for (const { t, rock } of meets) {
      if (events.length >= MOST) break;
      for (let i = 0; i < 3; i++) ship[i] = moved[i] * (t - 1);
      ship[1] += y;
      const out = [0, 0, 0], d = this.#clearance(rock, ship, out);
      const blow = this.#strike(rock, out, velocityNow, ship, y);
      if (!blow) continue;
      // (leaning on it is no blow: it only holds)
      if (blow.closing > 3) events.push(blow);
      for (let i = 0; i < 3; i++) { velocityNow[i] += blow.push[i]; push[i] += blow.push[i]; }
      if (blow.kind === 'graze' || blow.kind === 'chip') {
        // Where the rock holds, the rest of this frame's way is gone the way the ship now goes.
        left = dt * (1 - t);
        for (let i = 0; i < 3; i++) shift[i] = moved[i] * (t - 1) + velocityNow[i] * left + out[i] * Math.max(0, .08 - d);
        break;
      }
    }
    this.#sand(r, y, turn, way, dt);
    return events;
  }

  #strike(rock, out, velocity, ship, y) {
    const closing = -dot(velocity, out);
    if (closing < .02) return null;
    const { rocks } = this, { loose } = rock, id = loose ? null : rock.level + ':' + rocks.key(rock.i, rock.j), worn = loose ? loose.worn : this.worn.get(id) ?? 0;
    const said = verdict(rock.radius, closing, worn), whole = loose ? rock : rocks.at(rock.level, rock.i, rock.j);
    const seed = whole.words[0] ^ whole.words[2], rand = lots(seed + Math.round(worn * 997)), gone = said.kind === 'shatter' || said.kind === 'split';
    if (loose) { if (gone) loose.gone = true; } else if (gone) { rocks.break(rock); this.worn.delete(id); } else if (said.harm > .002) this.worn.set(id, worn + said.harm);
    // where they touch: on the side of the rock that looks at the ship
    const at = out.spot ?? [0, 1, 2].map(i => [rock.x, rock.y, rock.z][i] + out[i] * rock.radius * .9);
    const event = {
      kind: said.kind, radius: rock.radius, mass: said.mass, harm: said.harm, closing, energy: said.energy, seed, level: rock.level, i: rock.i, j: rock.j,
      at: [at[0], at[1] - y, at[2]], centre: [rock.x, rock.y - y, rock.z], out: out.slice(0, 3), velocity: velocity.slice(),
      push: out.map(v => v * said.slow).slice(0, 3), words: whole.words.slice(), form: rockForm(whole, this.time), lane: rocks.lane.slice(), pieces: [], loose: loose ?? null,
    };
    this.#pieces(event, rand);
    return event;
  }

  // What flies off, each with its own way to go: { at, velocity, radius, large }.
  #pieces(e, rand) {
    const { kind, radius: r, out, velocity: v, closing } = e, away = [0, 1, 2].map(i => v[i] + e.push[i]);
    // the ship as it goes on; what broke goes with it for the most part, aside and falling back
    const share = SHIP_MASS / (SHIP_MASS + e.mass), sway = kind === 'shatter' ? .13 + .17 * rand() : .08;
    const burst = clamp(sway * closing * Math.sqrt(share), 1.4, 85);
    const count = kind === 'shatter' ? Math.round(clamp(5 + 3.2 * r, 5, 13)) : kind === 'split' ? 3 + Math.floor(rand() * 3) : kind === 'chip' ? 2 + Math.floor(3 * rand()) : 0;
    const full = kind === 'shatter' ? .55 : kind === 'split' ? .82 : .0035 * (1 + 3 * e.harm);
    const parts = Array.from({ length: count }, () => .25 + rand() ** (kind === 'split' ? 1 : 2.2)), sum = parts.reduce((a, b) => a + b, 0);
    for (const part of parts) {
      const radius = Math.min(r * .86, kind === 'chip' ? 3.4 : 1e3, r * Math.cbrt(full * part / sum));
      const z = 2 * rand() - 1, a = 6.2831853 * rand(), s = Math.sqrt(1 - z * z), any = [s * Math.cos(a), z, s * Math.sin(a)];
      // off the face that was struck for a chip, all round for a rock that came apart
      const lean = dot(any, out), side = any.map((c, i) => c - out[i] * lean), long = len(side) || 1;
      const from = kind === 'chip' || kind === 'graze' ? e.at : e.centre, room = kind === 'chip' ? .4 * radius : r * .52;
      const go = .25 + 1.5 * rand();
      const back = kind === 'chip' ? -(.25 + .4 * rand()) : .16 + .5 * Math.abs(lean);
      const carried = kind === 'chip' ? .10 + .2 * rand() : share * (.80 + .16 * rand());
      e.pieces.push({
        radius, large: radius > .34, spin: (rand() - .5) * clamp(burst / radius, .15, 9), lot: rand(),
        at: from.map((c, i) => c + (side[i] / long * .8 + any[i] * .3) * room),
        velocity: [0, 1, 2].map(i => (kind === 'chip' ? v[i] : away[i]) * carried + (side[i] / long * go + any[i] * .2) * burst - out[i] * burst * back),
      });
    }
  }

  // Grains too small to turn the ship: only how many of them the hull has gone through.
  #sand(r, y, turn, way, dt) {
    const { rocks } = this, finest = rocks.sizes[rocks.sizes.length - 1];
    const thick = Math.max(0, 1 - Math.abs(y) / finest.deep);
    this.grit = thick > 0 ? rocks.crowd(r, turn) * thick * way / dt * 260 / (finest.cell * finest.cell * finest.deep) * .55 : 0;
  }
}

// A field that comes back by itself once it has been let alone.
export class Shield {
  constructor() { this.level = 1; this.rest = 0; }
  take(energy) { this.level = Math.max(.06, this.level - (.02 + .34 * (1 - Math.exp(-energy / 1.4e9)))); this.rest = 2.2; }
  update(dt) { if (this.rest > 0) this.rest -= dt; else this.level = Math.min(1, this.level + .11 * dt); return this.level; }
}
