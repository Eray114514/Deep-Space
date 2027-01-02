// What has been pressed into the ground: the last steps of whoever walks here, and
// where a ship has stood. Nothing is drawn for them: the shaders of sand, snow and
// dust take them into the height of the ground (webgpu/world/materials/track-wgsl.js).
import { RUT_ENDS, RUT_FADE, RUT_KIND, RUT_KNOBS, RUT_LAP, RUT_LEAN, RUT_NEXT, RUT_STEP, RUT_WIDE, TRACK_CAP, TRACK_CELL, TRACK_SIDE, TRACK_SLOTS, WHEEL } from './webgpu/world/materials/track-wgsl.js';

const SHOE = 0.24, MARGIN = 0.07, FAR = 90, CLOSE = 12, LAST = 16;   // metres round a print that it changes, more for the way a look slides, how far off they are told of, and how far off first; and how many of the oldest fade before they are given up
// How deep a step goes, metres; how sharp its edge stays; and in how many seconds it has sunk to a third
const GROUND = {
  sand: { deep: 0.019, crisp: 0.14, lasts: 260 },
  damp: { deep: 0.0115, crisp: 0.80, lasts: 1500 },
  snow: { deep: 0.040, crisp: 0.55, lasts: 1800 },
  dust: { deep: 0.017, crisp: 1.0, lasts: Infinity },   // where there is no air nothing ever fills them
};
const GAIT = { crouch: 0.85, walk: 1, run: 1.32, land: 1.6 };

/** How fast the sea takes a print `rise` metres over it: seconds until it is down to a third. */
export function washedIn(rise) { return Number.isFinite(rise) ? 3.5 * Math.exp(Math.max(rise, 0) / 0.055) : Infinity; }

export class GroundTracks {
  constructor(cap = TRACK_CAP) { this.cap = cap; this.planetId = null; this.marks = []; this.revision = 0; this.left = false; }

  setPlanet(id) { if (id !== this.planetId) { this.planetId = id; this.clear(); } }
  clear() { for (const m of this.marks) m.gone = Infinity; this.marks.length = 0; this.revision++; }

  /**
   * One foot comes down. at: body-local metres (any height); way: body-local direction it points.
   * ground: 'sand' | 'damp' | 'snow' | 'dust', or a number from 0 dry to 1 damp sand; rise: metres over the sea.
   */
  tread({ at, way, side = 0, gait = 'walk', ground = 'sand', rise = Infinity, sunk = 0 }) {
    const wet = typeof ground === 'number' ? Math.min(Math.max(ground, 0), 1) : 0, a = typeof ground === 'number' ? GROUND.sand : GROUND[ground]; if (!a) return null;
    const b = GROUND.damp, mix = (k) => a[k] + (b[k] - a[k]) * wet, r = Math.hypot(at.x, at.y, at.z), up = [at.x / r, at.y / r, at.z / r];
    let f = way.x * up[0] + way.y * up[1] + way.z * up[2]; let e = [way.x - up[0] * f, way.y - up[1] * f, way.z - up[2] * f]; const l = Math.hypot(...e); if (!(l > 1e-6)) return null; e = e.map((v) => v / l);
    if (!side) { this.left = !this.left; side = this.left ? 1 : -1; }
    // to the left is up x way; runners set their feet nearly in one line, and a little turned out
    const s = [up[1] * e[2] - up[2] * e[1], up[2] * e[0] - up[0] * e[2], up[0] * e[1] - up[1] * e[0]], aside = (gait === 'run' ? 0.055 : gait === 'land' ? 0.16 : 0.095) * side, out = 0.10 * side;
    const point = e.map((v, i) => v * Math.cos(out) + s[i] * Math.sin(out)), place = [at.x + s[0] * aside, at.y + s[1] * aside, at.z + s[2] * aside];
    return this.press({ place, point, kind: side, deep: sunk > 0.05 ? sunk * 1.08 : mix('deep') * (GAIT[gait] ?? 1), crisp: mix('crisp'), lasts: mix('lasts'), rise, radius: sunk > 0.05 ? SHOE + 0.06 : SHOE });
  }
  /** Both feet at once, after a fall; hard: 0 to 1. */
  land({ hard = 0.4, ...step }) {
    for (const side of [1, -1]) { const m = this.tread({ ...step, side, gait: 'land' }); if (m) m.deep *= step.sunk > 0.05 ? 1 + 0.25 * hard : 0.75 + 0.6 * hard; }
  }
  /** A round pad, as of a ship's gear (halcyon has not been asked to call this yet). */
  pad({ at, radius = 0.5, deep = 0.035, crisp = 0.5, lasts = Infinity, rise = Infinity }) {
    return this.press({ place: [at.x, at.y, at.z], point: null, kind: 0, deep, crisp, lasts, rise, radius: radius + 0.09, pad: radius });
  }
  /**
   * A length of rut: from a planet-local place on the ground, along a level direction. half: half its width.
   * open: whether it runs out, before its start and past its end, as round as the wheel that stood there (a board's: up to there), or is
   * gone on with by another. mark: one laid before, that has got longer or deeper since. wide, next: which of RUT_WIDE at its beginning and at its end; press: how deep, if it is known; knobs: with what a bicycle's tyre has on it.
   */
  rut({ from, way, long, open = [false, false], half = 0.19, ground = 'sand', rise = Infinity, slip = 0, sunk = 0, wide = 0, next = wide, press = 0, knobs = false, mark = null }) {
    const wet = typeof ground === 'number' ? Math.min(Math.max(ground, 0), 1) : 0, a = typeof ground === 'number' ? GROUND.sand : GROUND[ground]; if (!a) return null; const ends = [wide, next].map((k) => RUT_WIDE[k]); if (wide) half = Math.max(...ends);
    const mix = (k) => a[k] + (GROUND.damp[k] - a[k]) * wet, deep = press ? press : sunk > 0.045 ? sunk * (1.06 + 0.3 * slip) : Math.min(mix('deep') * (1.45 + 0.8 * slip), 0.041);
    // (told in whole steps: what is over goes to the far end, and the near one stays where it is)
    const [back, on] = open.map((v, i) => v ? wide ? 0 : Math.sqrt(2 * WHEEL * deep) : wide ? RUT_FADE + RUT_LEAN * ends[i] : RUT_LAP), whole = Math.min(Math.max(Math.ceil((long + back + on) / 2 / RUT_STEP), 1), RUT_ENDS - 1) * RUT_STEP, mid = whole - back;
    const now = { place: [from.x + way.x * mid, from.y + way.y * mid, from.z + way.z * mid], point: [way.x, way.y, way.z], kind: 0, long: whole, open: [...open], half, wide, next, knobs, deep, crisp: mix('crisp'), lasts: mix('lasts'), rise, radius: whole + half };
    if (!(mark?.gone < 4)) return this.press(now);
    this.revision++; return Object.assign(mark, now, { age: 0, gone: 0 });
  }
  press(mark) {
    // (deep snow closes round the leg: the hole opens as the boot is drawn out of it)
    mark.age = 0; mark.gone = 0; if (!mark.long) mark.open = 1; if (Math.abs(mark.kind) === 1 && mark.deep > 0.05) { mark.open = 0; this.stands ??= {}; this.stands[mark.kind] = mark; }
    this.marks.push(mark); if (this.marks.length > this.cap) this.marks.shift().gone = Infinity; this.revision++; return mark;
  }

  update(dt) {
    if (!(dt > 0) || !this.marks.length) return; let changed = false;
    for (const m of this.marks) {
      const next = m.open < 1 && (this.stands[m.kind] !== m || this.stands[-m.kind]); if (next && (next === true || next.age < m.age && next.age > 0.12)) { m.open = Math.min(1, m.open + dt / 0.22); this.waited = 1; changed = true; }
      m.age += dt; const rate = 1 / m.lasts + 1 / washedIn(m.rise); if (rate > 0) { m.gone += dt * rate; changed = true; }
    }
    // (they are told again to the shaders some times a second: by themselves they change slowly)
    this.waited = (this.waited ?? 0) + dt; if (changed && this.waited > 0.12) { this.waited = 0; this.marks = this.marks.filter((m) => m.gone < 4); this.revision++; }
  }

  /** Lay them out for an eye at `eye` (body-local) on a chart with columns T, B, N. */
  fill(eye, frame, planetId, out) {
    const e = frame.elements ?? frame, { at, kind, cells } = out; if (planetId !== this.planetId || !this.marks.length) { out.count = 0; return out; }
    cells.fill(0); let n = 0; const marks = this.marks, filled = marks.length;
    // (the table comes round every few paces: those close by are told first, so that far ones never crowd them out)
    for (let turn = 0; turn < 2; turn++) for (let i = filled - 1; i >= 0 && n < Math.min(this.cap, 255); i--) {
      const m = marks[i], x = m.place[0] - eye.x, y = m.place[1] - eye.y, z = m.place[2] - eye.z, off = x * x + y * y + z * z; if (off > FAR * FAR || (off > CLOSE * CLOSE) !== (turn === 1)) continue;
      const u = x * e[0] + y * e[1] + z * e[2], v = x * e[3] + y * e[4] + z * e[5], old = filled > this.cap - LAST ? Math.min((i + 1) / LAST, 1) : 1, whole = m.deep * Math.exp(-m.gone) * old, deep = m.open < 1 ? Math.min(whole, 0.045 + (whole - 0.045) * m.open) : whole; if (deep < 0.0004) continue;
      const k = n++; at[k * 4] = u; at[k * 4 + 1] = v;
      if (m.long) {
        const a = m.point[0] * e[0] + m.point[1] * e[1] + m.point[2] * e[2], b = m.point[0] * e[3] + m.point[1] * e[4] + m.point[2] * e[5], l = Math.hypot(a, b) || 1;
        at[k * 4 + 2] = a / l * deep; at[k * 4 + 3] = b / l * deep; kind[k] = 4 + Math.round(m.long / RUT_STEP) + RUT_ENDS * (m.open[0] + 2 * m.open[1]) + RUT_KIND * (m.wide || 0) + RUT_NEXT * (m.next || 0) + (m.knobs ? RUT_KNOBS : 0) + 0.9 * Math.max(m.crisp * Math.exp(-0.6 * m.gone), 0.1);
        // only the cells it truly crosses: a rut is long and thin
        const r = m.long + m.half + MARGIN, reach = 0.75 * TRACK_CELL;
        for (let cy = Math.floor((v - r) / TRACK_CELL); cy <= Math.floor((v + r) / TRACK_CELL); cy++) for (let cx = Math.floor((u - r) / TRACK_CELL); cx <= Math.floor((u + r) / TRACK_CELL); cx++) {
          const p = (cx + 0.5) * TRACK_CELL - u, q = (cy + 0.5) * TRACK_CELL - v; if (Math.abs(p * a + q * b) / l > m.long + reach || Math.abs(q * a - p * b) / l > m.half + MARGIN + reach) continue;
          const c = ((cy & (TRACK_SIDE - 1)) * TRACK_SIDE + (cx & (TRACK_SIDE - 1))) * TRACK_SLOTS; for (let s = 0; s < TRACK_SLOTS; s++) if (!cells[c + s]) { cells[c + s] = k + 1; break; }
        }
        continue;
      }
      if (m.pad) { at[k * 4 + 2] = deep; at[k * 4 + 3] = m.pad; kind[k] = 2 + m.crisp; }
      else { const a = m.point[0] * e[0] + m.point[1] * e[1] + m.point[2] * e[2], b = m.point[0] * e[3] + m.point[1] * e[4] + m.point[2] * e[5], l = Math.hypot(a, b) || 1; at[k * 4 + 2] = a / l * deep; at[k * 4 + 3] = b / l * deep; kind[k] = m.kind * Math.max(m.crisp * Math.exp(-0.6 * m.gone), 0.1); }
      const r = m.radius + MARGIN;
      for (let cy = Math.floor((v - r) / TRACK_CELL); cy <= Math.floor((v + r) / TRACK_CELL); cy++) for (let cx = Math.floor((u - r) / TRACK_CELL); cx <= Math.floor((u + r) / TRACK_CELL); cx++) {
        const c = ((cy & (TRACK_SIDE - 1)) * TRACK_SIDE + (cx & (TRACK_SIDE - 1))) * TRACK_SLOTS; for (let s = 0; s < TRACK_SLOTS; s++) if (!cells[c + s]) { cells[c + s] = k + 1; break; }
      }
    }
    out.count = n; return out;
  }
}

/** The uniforms of TRACK_LAYOUT for one material, and what fill writes to. (Bytes of a word lie low first, as the shader takes them.) */
export function trackUniforms() {
  const at = new Float32Array(TRACK_CAP * 4), kind = new Float32Array(TRACK_CAP), words = new Uint32Array(TRACK_SIDE * TRACK_SIDE * 2), out = { at, kind, cells: new Uint8Array(words.buffer), count: 0, seen: -1 };
  return { out, uniforms: { uTrackAt: { value: at }, uTrackKind: { value: kind }, uTrackCells: { value: words }, uTrackCount: { get value() { return out.count; } } } };
}

export const groundTracks = new GroundTracks();
