// What the sky over a place is going to do: when the sun comes up or goes down there,
// when something passes in front of it, and where one has to stand to see that. Read off
// the orbits alone, hours in and hours out; no renderer, no clock (tools/skyeventstest.js).
// Whatever takes long is a generator, and is done a piece at a time.
import { Quaternion, Vector3 } from 'three';
import { eclipseFraction, orbitalPosition, orientationAt, seenStarRadius } from './astronomy.js';
import { dayLength } from './time-warp.js';

const { abs, acos, asin, atan2, cos, max, min, sin, sqrt, PI } = Math;
const clamp = (v, a, b) => max(a, min(b, v));
const LEAST = .12;                       // of the sun, for it to be called an eclipse
const OF_TWO = .7;                       // and of all the light there is where two suns shine: with one of them left it stays day
const UP = .05;                          // sine of the least height at which the sun is seen over the land
const WELL = .22;                        // and of the least that is looked for, where one can choose where to stand
const NEAR_FULL = .66;                   // hours before the deepest of it that one is brought to
const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _d = new Vector3(), _q = new Quaternion();

export class SkyEvents {
  /** system: the spec of a star system (generateSystemSpec). */
  constructor(system) {
    this.system = system; this.bodies = new Map(system.bodies.map((b) => [b.bodyId, b]));
    this.stars = system.isBlackHoleSystem ? system.stars.filter((s) => s.orbit) : system.stars;
    this.least = this.stars.length > 1 ? OF_TWO : LEAST;
  }

  // ---- where things are, from the middle of the system ----------------------------------

  /** A body's middle. */
  at(id, hours, out = new Vector3()) {
    const spec = this.bodies.get(id); orbitalPosition(spec.orbit, hours, out);
    return spec.parentId ? out.add(this.at(spec.parentId, hours, new Vector3())) : out;
  }
  /** A star's middle. */
  star(i, hours, out = new Vector3()) {
    const { stars, system } = this;
    if (system.isBlackHoleSystem) return stars.length ? orbitalPosition(stars[i].orbit, hours, out) : out.set(0, 0, 0);
    if (stars.length < 2) return out.set(0, 0, 0);
    const all = stars[0].massSolar + stars[1].massSolar; return orbitalPosition(system.binaryOrbit, hours, out).multiplyScalar(i ? stars[0].massSolar / all : -stars[1].massSolar / all);
  }
  /** Which star is the sun of a place, being the brightest there. */
  sunOf(point, hours) {
    let best = 0, most = -1; for (let i = 0; i < this.stars.length; i++) { const l = this.stars[i].luminositySolar / max(1, this.star(i, hours, _d).distanceToSquared(point)); if (l > most) { most = l; best = i; } } return best;
  }
  /** The way to its sun, fast to the ground of a body. */
  sun(id, hours, out = new Vector3()) {
    const at = this.at(id, hours, _a); this.star(this.sunOf(at, hours), hours, out);
    return out.sub(at).normalize().applyQuaternion(orientationAt(this.bodies.get(id), hours, _q).invert());
  }
  /** Hours from noon to noon. */
  day(id, hours) { const spec = this.bodies.get(id), v = new Vector3(); return dayLength((h) => this.sun(id, h, v).toArray(), hours, spec.rotationPeriodHours); }
  year(id) { const spec = this.bodies.get(id); return spec.parentId ? this.year(spec.parentId) : spec.orbit.periodHours; }

  // ---- the sun over the land ---------------------------------------------------------------

  /** The next hour at which the sun comes up ('sunrise') or goes down at `up`, within a year; or null. Near a pole that may be months off. */
  horizon(id, up, kind, from) {
    const v = new Vector3(), high = (h) => this.sun(id, h, v).dot(up), way = kind === 'sunrise' ? 1 : -1, day = min(this.day(id, from), this.year(id)), year = this.year(id);
    const look = (start, long) => {
      const step = day / 160; let was = high(start) * way;
      for (let h = start + step; h <= start + long; h += step) {
        const now = high(h) * way;
        if (was < 0 && now >= 0) { let a = h - step, b = h; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (high(m) * way < 0) a = m; else b = m; } return b; }
        was = now;
      }
      return null;
    };
    const soon = look(from, 2.2 * day); if (soon !== null) return soon;
    // it does not come to the horizon in these days: on to the season in which it does
    const latitude = asin(clamp(up.y, -1, 1)), on = max(day, year / 1500);
    for (let h = from + 2 * day; h < from + 1.1 * year; h += on) {
      const tilt = asin(clamp(this.sun(id, h, v).y, -1, 1));
      if (cos(latitude - tilt) > 0 && -cos(latitude + tilt) < 0) { const found = look(max(from, h - on), on + 2.2 * day); if (found !== null) return found; }
    }
    return null;
  }

  // ---- what passes in front of it --------------------------------------------------------------

  /** What can hide a good part of the sun of a body. */
  hiders(id) {
    const me = this.bodies.get(id), out = [];
    for (const b of this.system.bodies) {
      if (b === me) continue;
      const kin = b.parentId === id || me.parentId === b.bodyId || me.parentId && me.parentId === b.parentId, ring = (s) => (s.parentId ? this.bodies.get(s.parentId) : s).orbit.renderRadius;
      const far = b.parentId === id ? b.orbit.renderRadius : me.parentId === b.bodyId ? me.orbit.renderRadius : kin ? abs(me.orbit.renderRadius - b.orbit.renderRadius) : ring(me) - ring(b);
      if (!(far > 0)) continue;
      const to = ring(me), star = seenStarRadius(this.stars[0] ?? { radiusRender: 1 }, to) / to; if ((b.radius / far / star) ** 2 < LEAST) continue;
      // how fast its shadow may go over the body, at most
      const v = (s) => 2 * PI * s.orbit.renderRadius / s.orbit.periodHours * (1 + 1.5 * (s.orbit.eccentricity || 0)), turn = 2 * PI / this.year(id);
      const fast = kin ? (me.parentId === b.bodyId ? v(me) : b.parentId === id ? v(b) : v(me) + v(b)) + turn * far : (v(me) + v(b)) * to / max(ring(b), 1);
      out.push({ spec: b, fast: fast * 1.15 });
    }
    return out;
  }

  /** The middle of the light of all suns, as a place sees it. */
  #light(point, hours) {
    const out = new Vector3(); let all = 0; for (let i = 0; i < this.stars.length; i++) { const at = this.star(i, hours, _d), l = this.stars[i].luminositySolar / max(1, at.distanceToSquared(point)); out.addScaledVector(at, l); all += l; } return out.divideScalar(all || 1);
  }

  /** How far the middle of the shadow of `k` falls beside the middle of the body, and whether it is behind it at all. both: that of all suns together. */
  #shadow(id, k, hours, both = false) {
    const P = this.at(id, hours, new Vector3()), L = both ? this.#light(P, hours) : this.star(this.sunOf(P, hours), hours, new Vector3()), K = this.at(k.spec.bodyId, hours, new Vector3());
    const way = K.clone().sub(L), lit = way.length(); way.divideScalar(lit); const on = _a.subVectors(P, K).dot(way), aside = way.clone().multiplyScalar(on).add(K).sub(P);
    return { P, L, K, way, lit, on, aside, miss: aside.length() };
  }

  /** One after the other, every time the shadow of something lies on the lit side of a body: { by, start, end }. yields null now and then. */
  *passes(id, from, until) {
    const R = this.bodies.get(id).radius, ways = this.hiders(id).map((k) => ({ k, h: from, next: undefined }));
    const gap = (k, h) => { const s = this.#shadow(id, k, h); return s.on <= 0 ? .8 * s.P.distanceTo(s.K) : s.miss - R - .9 * k.spec.radius; };
    const search = function* (one) {
      const { k } = one, least = .12 * (R + k.spec.radius) / k.fast; let h = one.h, n = 0;
      while (h < until) {
        const far = gap(k, h); if (++n % 60 === 0) yield null;
        if (far > 0) { h += max(least, .85 * far / k.fast); continue; }
        // (begun already, or met on the way)
        const edge = (a, b, out) => { for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (gap(k, m) > 0 === out) a = m; else b = m; } return (a + b) / 2; };
        const start = h > one.h && gap(k, h - least) > 0 ? edge(h - least, h, true) : h; let end = h; while (gap(k, end) <= 0 && end < until + 2000) end += least; end = edge(end - least, end, false);
        one.h = end + least; return { by: k.spec, start, end };
      }
      one.h = until; return null;
    };
    for (;;) {
      for (const one of ways) if (one.next === undefined) one.next = yield* search(one);
      const first = ways.filter((w) => w.next).sort((a, b) => a.next.start - b.next.start)[0]; if (!first) return;
      const pass = first.next; first.next = undefined; yield pass;
    }
  }

  /** Over a place of a body: how much of the light of its suns is hidden, 0 to 1, and the sine of the height of the brightest. */
  over(id, up, hours, hiders = this.hiders(id)) {
    const spec = this.bodies.get(id), P = this.at(id, hours, new Vector3()), n = _c.copy(up).applyQuaternion(orientationAt(spec, hours, _q)), eye = _b.copy(n).multiplyScalar(spec.radius + 2).add(P);
    const main = this.sunOf(P, hours), L = this.star(main, hours, new Vector3()), high = _d.subVectors(L, eye).normalize().dot(n);
    if (high < -.1) return { hidden: 0, high };
    const before = hiders.map((k) => ({ position: this.at(k.spec.bodyId, hours, new Vector3()), radius: k.spec.radius })); let all = 0, gone = 0;
    for (let i = 0; i < max(1, this.stars.length); i++) {
      const at = i === main ? L : this.star(i, hours, new Vector3()), far = eye.distanceTo(at); if (i !== main && _d.subVectors(at, eye).dot(n) < 0) continue;      // (set already)
      const l = (this.stars[i]?.luminositySolar ?? 1) / max(1, far * far); all += l; gone += l * (1 - eclipseFraction(eye, at, seenStarRadius(this.stars[i] ?? { radiusRender: 1 }, far), before));
    }
    return { hidden: gone / all, high };
  }

  /** What is seen of a pass at `up`: { begin, deep, hidden, high, by, arrive }, or null. */
  seen(id, pass, up, from = -Infinity) {
    const hiders = this.hiders(id), start = max(pass.start - .5, from), long = pass.end + .5 - start, n = 90; if (long <= 0) return null;
    // (a sun that has just come up counts for half: it is waited for until it stands well over the land)
    const at = (h) => { const o = this.over(id, up, h, hiders); return o.high > UP ? o.hidden * (.5 + .5 * clamp((o.high - UP) / (WELL - UP), 0, 1)) : 0; };
    let most = 0, top = -1; const all = []; for (let i = 0; i <= n; i++) { const c = at(start + long * i / n); all.push(c); if (c > most) { most = c; top = i; } }
    if (most < this.least / 2) return null;
    const h = (i) => start + long * i / n, when = (level, i) => { let k = i; while (k > 0 && all[k - 1] >= level) k--; if (!k) return h(0); let a = h(k - 1), b = h(k); for (let s = 0; s < 14; s++) { const m = (a + b) / 2; if (at(m) >= level) b = m; else a = m; } return b; };
    const begin = when(.0075, top), deep = when(.97 * most, top), { hidden, high } = this.over(id, up, deep, hiders); if (hidden < this.least) return null;
    return { begin, deep, hidden, high, by: pass.by, arrive: max(begin, deep - NEAR_FULL) };
  }

  /**
   * Where on the body a pass is seen best, no farther from `near` than need be: { dir, deep, hidden, high, by }, or null.
   * after: not before that hour. land(dir, sun): whether one can stand there and look that way, both fast to the ground.
   */
  place(id, pass, near, { after = -Infinity, land = null } = {}) {
    const spec = this.bodies.get(id), hiders = this.hiders(id), R = spec.radius, start = max(pass.start, after); if (start >= pass.end) return null;
    const k = hiders.find((o) => o.spec === pass.by), wide = min(.9, pass.by.radius / R), out = []; const e = new Vector3(), n = new Vector3(); let sun = null;
    const offer = (dir, h) => { const o = this.over(id, dir, h, hiders); if (o.hidden >= this.least && o.high >= WELL * .7) out.push({ dir: dir.clone(), sun, deep: h, ...o, by: pass.by, far: near ? acos(clamp(dir.dot(near), -1, 1)) : 0 }); };
    const two = this.stars.length > 1, n_ = two ? 26 : 13;
    for (let i = 0; i < n_; i++) {
      const h = start + (pass.end - start) * (i + .5) / n_, s = this.#shadow(id, k, h, two), turn = orientationAt(spec, h, new Quaternion()).invert();
      const sunward = s.way.clone().negate().applyQuaternion(turn), inside = s.miss < R * .98, middle = (inside ? s.aside.clone().addScaledVector(s.way, -sqrt(R * R - s.miss ** 2)) : s.aside.clone().setLength(R * .95).addScaledVector(s.way, -R * .31)).applyQuaternion(turn).normalize();
      sun = sunward; offer(middle, h);
      e.crossVectors(Math.abs(middle.y) < .9 ? _a.set(0, 1, 0) : _a.set(1, 0, 0), middle).normalize(); n.crossVectors(middle, e);
      for (const r of [.3, .6]) for (let j = 0; j < 8; j++) offer(_a.copy(middle).addScaledVector(e, r * wide * cos(j * PI / 4)).addScaledVector(n, r * wide * sin(j * PI / 4)).normalize().clone(), h);
      // (behind something large all of the day side has it: no farther round than to where the sun stands well up)
      if (near && wide > .5) { const a = acos(clamp(near.dot(sunward), -1, 1)), to = acos(.42); if (a > to) offer(near.clone().multiplyScalar(sin(to) / sin(a)).addScaledVector(sunward, sin(a - to) / sin(a)).normalize(), h); }
    }
    if (!out.length) return null;
    const most = max(...out.map((o) => o.hidden)); for (const o of out) o.cost = o.far + 3 * max(0, .95 * most - o.hidden) + 1.5 * max(0, WELL - o.high);
    // (to ask after the land takes time: only of the best, and of none that is much worse than the first)
    out.sort((a, b) => a.cost - b.cost); let best = out[0];
    if (land) for (const o of out.slice(0, 20)) { if (o.cost > out[0].cost + .5) break; if (land(o.dir, o.sun)) { best = o; break; } }
    // told by the hour at which whoever stands there sees most of it
    const there = this.seen(id, pass, best.dir, start); return there ? { ...best, deep: there.deep, hidden: there.hidden, high: there.high } : best;
  }

  /**
   * The next eclipse for whoever stands at `up`: { here, away }. here: as `seen`; away: a place on the same
   * body where one is seen that is not seen here, `lead` hours from now or later. yields now and then.
   */
  *eclipse(id, up, from, { lead = 8, land = null, until = from + clamp(1.05 * this.year(id), 1500, 12000) } = {}) {
    let away = null, tried = 0;
    for (const pass of this.passes(id, from, until)) {
      if (!pass) { yield; continue; }
      const here = this.seen(id, pass, up, from); if (here) return { here, away: null };
      if (tried < 6 && (!away || away.hidden < .5)) { const p = this.place(id, pass, up, { after: from + lead, land }); if (p) { tried++; if (!away || p.hidden > away.hidden) away = p; } }
      yield;
    }
    return { here: null, away };
  }

  /** On which other body of the system one is seen soonest: { id, ...place }, or null. fits(spec): whether one can stand on it. */
  *elsewhere(not, from, { lead = 24, fits = () => true, land = () => null } = {}) {
    let best = null;
    for (const spec of this.system.bodies) {
      if (spec.bodyId === not || !fits(spec)) continue; let tries = 0;
      for (const pass of this.passes(spec.bodyId, from + lead, min(best?.deep ?? Infinity, from + 12000))) {
        yield; if (!pass) continue;
        const p = this.place(spec.bodyId, pass, null, { after: from + lead, land: land(spec.bodyId) });
        if (p && p.hidden >= .5) { if (!best || p.deep < best.deep) best = { id: spec.bodyId, ...p }; break; }
        if (++tries > 5) break;
      }
    }
    return best;
  }
}

/** Whether the land leaves the way open from the ground at `dir` to a sun that stands `sun`: height(dir) over a world of radius R. */
export function openTo(sun, dir, R, height) {
  const high = asin(clamp(sun.dot(dir), -1, 1)), along = _a.copy(sun).addScaledVector(dir, -sun.dot(dir)).normalize(), eye = R + height(dir) + 2;
  for (let far = 30; far < 40000; far *= 2.2) {
    const a = far / R, top = R + height(_b.copy(dir).multiplyScalar(cos(a)).addScaledVector(along, sin(a)));
    if (atan2(top * cos(a) - eye, top * sin(a)) > high - .04) return false;
  }
  return true;
}

/** The end of a generator, all of it at once. */
export function finish(work) { let r; do r = work.next(); while (!r.done); return r.value; }

