// What STORK does for somebody with a board: brings it down on a line, fetches it again,
// and takes up whoever stands on it, over the hill to where the run begins. Where the
// hoist and the end of its line are at a moment, over a pad with its own axes (y up,
// metres). Nothing is drawn here (tools/boardruntest.js runs it).
import { MathUtils, Quaternion, Vector3 } from 'three';
import { ride } from '../../rover/delivery.js';

const { clamp, lerp, smoothstep, smootherstep } = MathUtils;
const COME = 7.4, HIGH = 820, ASIDE = 1250;           // seconds from first sight to the hover; metres up and off
const STILL = .5, GONE = 8;                            // it steadies itself; and is out of sight
export const HOVER = 13;                               // of its belly over what it works on: the flames end well over a head
export const TUCKED = 1.15;                            // of line that is out while it flies
export const STRAPS = 1.05;                            // the hook over a board that hangs in its straps
export const HANG = 1.04;                              // and over the soles of who hangs there by the belt
export const LINE = 11;                                // of line a rider hangs on
const LOWERS = 3.2, FREES = .45, REELS = 1.7;          // of the board, and of the empty hook
const REACHES = 2.3, TAKES = .55, RAISES = 2.8;
const HANDS = 1.5, CLIPS = 1.05, STANDS = 1.2, LETS = .55;        // a rider takes the hook, clips it on and holds; and at the top finds their feet, and lets go of it

const _a = new Vector3(), _x = new Vector3(), _q = new Quaternion(), LEVEL = new Quaternion();

/** Down out of the sky to over the pad, `at` metres high there. */
const comes = (t, way, out) => {
  const s = Math.max(0, 1 - t / COME), far = ASIDE * s ** 2.9;
  return out.set(way.from.x * far, way.at + way.high * HIGH * s ** 2.35, way.from.z * far);
};
const goes = (t, way, out) => {
  const k = Math.max(0, t), u = k ** 4 / (k * k + 2.6 * k + 3.2), { x = 0, y = way.at, z = 0 } = way.end || {};
  return out.set(x + way.off.x * 7.4 * u, y + way.high * 6.2 * u, z + way.off.z * 7.4 * u);
};

/** The moments of a piece of work, in seconds: kind 'bring' | 'fetch' | 'haul'. */
export function moments(kind, haul = null) {
  const hover = COME + STILL;
  if (kind === 'bring') { const down = hover + LOWERS; return { hover, down, free: down + FREES, leaves: down + FREES + .5, over: down + FREES + .5 + GONE }; }
  const hooked = hover + REACHES + (haul ? HANDS : 0), taut = hooked + (haul ? CLIPS : TAKES);
  if (kind === 'fetch') return { hover, hooked, taut, leaves: taut + RAISES, over: taut + RAISES + GONE };
  const there = taut + haul.time, down = there + LOWERS * .8, free = down + STANDS;
  return { hover, near: hooked - HANDS, hooked, taut, there, down, free, over: free + LETS + GONE, done: free + LETS, leaves: free + LETS };
}

/**
 * `t` seconds into it: the hoist's place, attitude and thrust, and how much line is `paid` out.
 * work: { kind, g, way, haul, when: moments() }. Into `out`, as delivery.js has it.
 */
export function workPose(t, work, out) {
  const { kind, g, haul, when } = work, way = work.path ??= { ...work.way, at: HOVER, end: haul && { x: haul.to.x, y: haul.to.y + HOVER, z: haul.to.z } };
  const hauls = haul && t > when.taut;
  if (t >= when.leaves) ride(goes, t - when.leaves, way, g, out, smoothstep(t, when.leaves, when.leaves + 1.6));
  else if (hauls && t < when.there + .4) ride((s, _, o) => haul.at(s, o), t - when.taut, way, g, out);
  else if (hauls) ride((s, _, o) => haul.at(haul.time, o), 0, way, g, out);
  else ride(comes, Math.min(t, COME + 1), way, g, out);
  // a hover is never quite still
  const works = smoothstep(t, COME - 1, COME + .4) * (1 - smoothstep(t, when.leaves, when.leaves + 1)), live = works * (hauls ? 1 - smoothstep(out.speed, .5, 4) : 1);
  out.hoist.position.x += live * .05 * Math.sin(t * 1.13); out.hoist.position.z += live * .06 * Math.sin(t * .83 + 1); out.hoist.position.y += live * .04 * Math.sin(t * 1.61);
  out.hoist.quaternion.multiply(_q.setFromAxisAngle(_x.set(1, 0, 0), live * .008 * Math.sin(t * .97))).multiply(_q.setFromAxisAngle(_x.set(0, 0, 1), live * .010 * Math.sin(t * 1.21 + 2)));
  if (kind === 'bring') out.paid = lerp(TUCKED, HOVER - STRAPS, smootherstep(t, when.hover - .3, when.down)) - (HOVER - STRAPS - TUCKED + .7) * smootherstep(t, when.free, when.free + REELS);
  else if (kind === 'fetch') out.paid = lerp(.45, HOVER - STRAPS, smootherstep(t, when.hover - .3, when.hooked)) - (HOVER - STRAPS - TUCKED) * smootherstep(t, when.taut, when.leaves + .6);
  else {
    // the line it takes one up by is no longer than it must be; at the end the rest of it is let out
    const lift = smootherstep(t, when.taut, when.taut + RAISES), low = smootherstep(t, when.there - .2, when.down);
    // (it stops before their chest, and the last of it they pull down to the belt)
    out.paid = lerp(.45, HOVER - HANG - .34, smootherstep(t, when.hover - .3, when.near)) + .34 * smoothstep(t, when.near, when.hooked) - (HOVER - HANG - LINE + 1.5) * lift + (HOVER - HANG - LINE + 1.5) * low - (HOVER - HANG - .45) * smootherstep(t, when.free, when.free + REELS * 1.4);
  }
  out.carries = kind === 'bring' ? t < when.free : kind === 'fetch' ? t >= when.taut : t >= when.taut && t < when.free;
  out.winds = Math.abs(out.paid - (work.was ?? out.paid)) > 1e-4 ? 1 : 0; work.was = out.paid;
  out.height = out.hoist.position.y - (haul && t > when.there ? haul.to.y : 0);
  out.over = t > when.over;
  return out;
}

/** The end of the line, straight under the hoist but for a little swing that dies away. */
export function hangs(t, work, out, at) {
  const { when } = work, since = work.kind === 'bring' ? t - when.hover : t - when.taut, much = clamp(out.paid / 6, 0, 1) * Math.exp(-Math.max(0, since) * .35);
  return at.copy(out.hoist.position).add(_a.set(0, -out.paid, 0).applyQuaternion(_q.copy(out.hoist.quaternion).slerp(LEVEL, .85))).add(_a.set(much * .12 * Math.sin(t * 1.5), 0, much * .15 * Math.sin(t * 1.35 + .7)));
}

/** The end of a line with a weight on it, where the other end is flown about. */
export class Swing {
  constructor() { this.at = new Vector3(); this.vel = new Vector3(); this.up = new Vector3(0, 1, 0); this.from = new Vector3(); }
  begin(at, from) { this.at.copy(at); this.from.copy(from); this.vel.set(0, 0, 0); this.up.set(0, 1, 0); }
  /** from: the upper end now; paid: how much line there is; air: 1 is as thick as at home. */
  update(dt, from, paid, g, air = 1, calm = .7) {
    const { at, vel, up } = this, n = Math.max(1, Math.ceil(dt * 120)), h = dt / n, start = _s.copy(this.from);
    for (let i = 1; i <= n && dt > 0; i++) {
      _a.lerpVectors(start, from, i / n);
      // the wind of the way, and what the hoist does to steady it
      vel.multiplyScalar(Math.max(0, 1 - .0011 * air * vel.length() * h)); vel.addScaledVector(_c.subVectors(from, start).divideScalar(dt).sub(vel), Math.min(1, calm * h)); vel.y -= g * h; at.addScaledVector(vel, h);
      _x.subVectors(at, _a); const long = _x.length(); if (long > paid) { _x.multiplyScalar(paid / Math.max(long, 1e-6)); _q3.copy(at); at.addVectors(_a, _x); vel.addScaledVector(_q3.sub(at), -1 / h); }
    }
    this.from.copy(from); up.subVectors(from, at).normalize(); return this;
  }
}
const _s = new Vector3(), _q3 = new Vector3(), _c = new Vector3();

const EVERY = 24, OVER = 9, CLOSE = 5, CLIMB = .62;    // metres from one look at the ground to the next, at most; of air under who hangs there, on the way and by either end; and how steeply it goes up a hill

/**
 * The way over the hill: from the pad to `to` (in its axes, on the ground), as straight as a
 * line drawn tight over whatever stands between; from the foot of a steep one, and down to it, plumb first.
 * ground(x, z): how high that is.
 */
export class Haul {
  constructor({ to, ground, g = 9.81 }) {
    this.to = { ...to };
    const far = this.far = Math.max(Math.hypot(to.x, to.z), 1), n = Math.max(4, Math.ceil(far / clamp(far / 160, 5, EVERY))), end = to.y + HOVER, hill = [], span = far / n;
    this.x = to.x / far; this.z = to.z / far;
    for (let i = 0; i <= n; i++) hill.push(ground(to.x * i / n, to.z * i / n));
    const under = (s) => { const u = clamp(s / span, 0, n), i = Math.min(Math.floor(u), n - 1); return lerp(hill[i], hill[i + 1], u - i); };
    // drawn, and looked at: where a corner that was rounded off comes too near the ground, once more and higher there
    const more = new Array(n + 1).fill(0);
    for (let round = 0; round < 6; round++) {
      this.#draw(n, span, far, end, (i) => { const s = i * span; return hill[i] + LINE + HANG + lerp(CLOSE, OVER, smoothstep(Math.min(s, far - s), 6, 90)) + more[i]; });
      let low = 0;
      for (const { s, y } of this.marks) { const e = Math.min(s, far - s); if (e < 2) continue; const short = CLOSE * .8 * smoothstep(e, 1, 9) - (y - LINE - HANG - under(s)); if (short > 0) { low = Math.max(low, short); const i = Math.round(s / span); for (let k = Math.max(1, i - 1); k <= Math.min(n - 1, i + 1); k++) more[k] = Math.max(more[k], more[k] + short + .5); } }
      if (!low) break;
    }
    const long = this.long, a = clamp(.42 * g, 1.6, 4.6), v = this.fast = Math.min(58, Math.sqrt(long * a / 1.875)); this.gains = 1.875 * v / a;
    this.goes = 2 * this.gains + (long - v * this.gains) / v; this.time = this.goes + RISE + SETTLE;
  }

  /** The line pulled tight over what is needed at each mark, its corners rounded; into marks, so many metres apart. */
  #draw(n, span, far, end, need) {
    // so far straight up first that the rest is not steeper than it climbs, and the same at the other end
    let first = 0, last = 0; const ys = [];
    for (let i = 1; i < n; i++) { ys[i] = need(i); first = Math.max(first, ys[i] - HOVER - CLIMB * i * span); last = Math.max(last, ys[i] - end - CLIMB * (far - i * span)); }
    ys[0] = HOVER + first; ys[n] = end + last;
    const hull = [];
    ys.forEach((y, i) => {
      while (hull.length > 1) { const [i0, y0] = hull[hull.length - 2], [i1, y1] = hull[hull.length - 1]; if ((y1 - y0) * (i - i0) <= (y - y0) * (i1 - i0)) hull.pop(); else break; }
      hull.push([i, y]);
    });
    const line = [{ s: 0, y: HOVER }, ...hull.map(([i, y]) => ({ s: i * span, y })), { s: far, y: end }], runs = [0];
    for (let i = 1; i < line.length; i++) runs.push(runs[i - 1] + Math.hypot(line[i].s - line[i - 1].s, line[i].y - line[i - 1].y));
    const long = this.long = runs.at(-1), m = this.n = Math.max(8, Math.ceil(long / 4)), step = long / m; let k = 0;
    const raw = Array.from({ length: m + 1 }, (_, i) => { const d = i * step; while (k < line.length - 2 && runs[k + 1] < d) k++; const f = clamp((d - runs[k]) / Math.max(runs[k + 1] - runs[k], 1e-6), 0, 1); return { s: lerp(line[k].s, line[k + 1].s, f), y: lerp(line[k].y, line[k + 1].y, f) }; });
    // (and both ends are left as they are)
    const wide = Math.max(1, Math.round(clamp(long * .12, 10, 60) / step));
    this.marks = raw.map((_, i) => { const w = Math.min(wide, i, m - i); let s = 0, y = 0, all = 0; for (let j = -w; j <= w; j++) { const much = 1 - Math.abs(j) / (w + 1); s += much * raw[i + j].s; y += much * raw[i + j].y; all += much; } return { s: s / all, y: y / all }; });
  }

  /** Metres along it, t seconds after it sets off. */
  along(t) {
    const { gains: T, fast: v, goes, long } = this, run = (u) => u ** 6 - 3 * u ** 5 + 2.5 * u ** 4;
    if (t <= 0) return 0; if (t >= goes) return long;
    if (t < T) return v * T * run(t / T);
    if (t > goes - T) return long - v * T * run((goes - t) / T);
    return v * T / 2 + v * (t - T);
  }

  at(t, out) {
    const u = this.along(t - RISE) / this.long * this.n, i = Math.min(Math.floor(u), this.n - 1), f = u - i, h = (k) => this.marks[clamp(k, 0, this.n)];
    // (through the marks without a corner at any of them)
    const a = h(i - 1), b = h(i), c = h(i + 1), d = h(i + 2), through = (a, b, c, d) => b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
    const s = through(a.s, b.s, c.s, d.s), up = smootherstep(t, 0, RISE + 2) * 4 * (1 - smootherstep(t, this.time - SETTLE - 5, this.time));
    return out.set(this.x * s, through(a.y, b.y, c.y, d.y) + up, this.z * s);
  }
}
const RISE = 1.6, SETTLE = 1.2;
