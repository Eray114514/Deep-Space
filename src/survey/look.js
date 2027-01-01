// What stands in a picture. Everything is asked of the world itself: rays go out through the
// picture until they meet the ground, and the ground says what kind of country it is; what is
// in the sky is looked for where it stands, behind no hill and no cloud. Nothing is judged.
//
// A generator, so that it can be spread over many frames while one is only looking about.
import { flowing } from '../atlas/falls.js';
import { fallsNear, notable } from '../atlas/notable.js';
import { inOrder } from './subjects.js';

const COLS = 6, ROWS = 5, FAR = 60000, NEAR = 25;
const FALLS = { reach: 6000, high: 12, seen: .016 };                // how near they have to be, and how much of the view they have to fill
// How far off a marked place still says what it is; the ones that rays find by themselves are not here.
const MARKS = { flowers: 1500, cliff: 5000, river: 1600, meadow: 1300, slope: 2600, canyon: 9000, basin: 14000, peak: 22000 };
const SHARE = { peak: 1, basin: 5, canyon: 4, dunes: 4, icecap: 5, rainforest: 4, marsh: 3 };      // rays that have to meet it
const SPEAKS = { marsh: 2500, rainforest: 9000 };    // (what is told by its plants is not told from afar)
const RAD = Math.PI / 180;

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const smoothFar = (R) => Math.sqrt(2 * R * 9000);

/**
 * view: { field, R, eye: metres in the world's own frame, up, right, above, ahead: unit vectors,
 *   tan: [half width, half height], floor: height of the eye over the ground, giant, air,
 *   marks: Places.of(), sun: dir, key: where the light comes from (of two suns together, not where either stands), morning, hidden: 0..1 of the sun, suns: [dir],
 *   bodies: [{ kind, id, dir, size: its radius as seen, lit: 0..1 }], ring: null or [inner, outer] in radii,
 *   cover: the most cloud there is within some miles, falling: null | 'rain' | 'snow' | 'storm', extra: [{ kind, id }] what others have seen for themselves }
 * Yields now and then; returns [{ kind, figure, dir, id }].
 */
export function* look(view) {
  const { field, R, eye, up, right, above, ahead, tan, floor, giant } = view, found = new Map(), full = view.full ?? 1e9;
  const add = (kind, more = {}) => { if (!found.has(kind)) found.set(kind, { kind, ...more }); };
  const inside = (d, hem = 1) => { const z = dot(d, ahead); if (z <= 1e-4) return false; return Math.abs(dot(d, right)) < z * tan[0] * hem && Math.abs(dot(d, above)) < z * tan[1] * hem; };
  const r0 = Math.hypot(eye.x, eye.y, eye.z), low = floor < 9000 && !giant && !!field;
  const q = { x: 0, y: 0, z: 0 };
  // Height of the ray over the ground so far along it.
  const over = (d, s) => {
    const x = eye.x + d.x * s, y = eye.y + d.y * s, z = eye.z + d.z * s, r = Math.hypot(x, y, z), k = 1 / r; q.x = x * k; q.y = y * k; q.z = z * k;
    return r - R - Math.max(field.height(q, Math.min(full, R / Math.max(2, s * .06))), field.hasLiquid ? field.seaLevel : -Infinity);
  };
  // Along a ray to the ground, or on past `far`: how far it got, and where it was then (in q).
  const run = (d, far) => {
    let s = NEAR, last = 0;
    while (s < far) {
      const h = over(d, s);
      if (h < 0) { let a = last, b = s; for (let i = 0; i < 6; i++) { const m = (a + b) / 2; if (over(d, m) < 0) b = m; else a = m; } over(d, b); return b; }
      if (h > 9500 && dot(d, up) > 0) return Infinity;
      last = s; s += Math.max(12, s * .11, h * .5);
    }
    return Infinity;
  };
  const open = (d, far = smoothFar(R)) => !low || run(d, Math.min(far, FAR)) === Infinity;

  // ---- on the ground -----------------------------------------------------------------
  if (low) {
    const meets = new Map(), live = !!field.landform && field.type !== 'toxic';
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
      const u = ((i + .5) / COLS * 2 - 1) * tan[0], v = ((j + .5) / ROWS * 2 - 1) * tan[1], k = 1 / Math.hypot(1, u, v);
      const d = { x: (ahead.x + right.x * u + above.x * v) * k, y: (ahead.y + right.y * u + above.y * v) * k, z: (ahead.z + right.z * u + above.z * v) * k };
      const s = run(d, FAR); yield; if (s === Infinity) continue;
      const at = { ...q }, h = field.height(at, R / 90); if (field.hasLiquid && h < field.seaLevel) continue;
      const count = (kind, figure = null) => { const m = meets.get(kind); if (m) { m.n++; if (figure > m.figure) { m.figure = figure; m.dir = at; } } else meets.set(kind, { n: 1, figure, dir: at }); };
      const place = notable(field, at);
      if (place && !(s > SPEAKS[place.kind]) && !(place.kind === 'peak' && s < 700)) count(place.kind, place.figure ?? null);
      yield;
    }
    for (const [kind, { n, figure, dir }] of meets) if (n >= (SHARE[kind] ?? 3)) add(kind, { figure, dir });

    const toward = (dir, lift, fine = R / 40) => {
      // to a spot on the ground, `lift` metres over it
      const h = field.height(dir, fine) + R + lift, x = dir.x * h - eye.x, y = dir.y * h - eye.y, z = dir.z * h - eye.z, s = Math.hypot(x, y, z);
      return { d: { x: x / s, y: y / s, z: z / s }, s };
    };
    // The spray at a fall's foot carries a bow of its own (src/webgpu/world/materials/waterfall-wgsl.js):
    // where the arch, 40 degrees about the point across from the sun, passes through sunlit spray.
    // (No cloud puts it out in the picture, so none does here: what can be seen is named.)
    const bowed = (fall, dir) => {
      const sun = view.key ?? view.sun, [wx, wy, wz] = fall.way, high = fall.high; if (dot(sun, up) < .07 || view.hidden > .5) return false;
      const c = toward(dir, -high * .8, full), k = high * .5, x = c.d.x * c.s + wx * k, y = c.d.y * c.s + wy * k, z = c.d.z * c.s + wz * k, s = Math.hypot(x, y, z), m = { x: x / s, y: y / s, z: z / s };
      if (s > 20 * high || run(m, s - 14) !== Infinity) return false;
      for (let a = 6; a < 1500; a *= 1.35) {
        const px = eye.x + x + sun.x * a, py = eye.y + y + sun.y * a, pz = eye.z + z + sun.z * a, r = Math.hypot(px, py, pz);
        if (r - R - field.height({ x: px / r, y: py / r, z: pz / r }, full) < 0) return false;       // (in the shade)
      }
      const from = Math.abs(dot(sun, up)) < .9 ? up : ahead;
      const f = dot(from, sun), t = { x: from.x - sun.x * f, y: from.y - sun.y * f, z: from.z - sun.z * f }, l = Math.hypot(t.x, t.y, t.z); t.x /= l; t.y /= l; t.z /= l;
      const e = { x: sun.y * t.z - sun.z * t.y, y: sun.z * t.x - sun.x * t.z, z: sun.x * t.y - sun.y * t.x }, S = Math.sin(40.5 * RAD), C = Math.cos(40.5 * RAD);
      // (the cloud: out from the foot of the fall along the water, low, and higher as it slows)
      const long = .42 * high + 7, foot = .4 * high; let n = 0;
      for (let i = 0; i < 180; i++) {
        const a = i * 2 * RAD, p = Math.cos(a) * S, w = Math.sin(a) * S, d = { x: t.x * p + e.x * w - sun.x * C, y: t.y * p + e.y * w - sun.y * C, z: t.z * p + e.z * w - sun.z * C };
        if (!inside(d, .97)) continue;
        // through the cloud over the pool, and not under the water
        for (let share = .4; share < 1.7; share += .1) {
          const f = s * share, ex = d.x * f - x, ey = d.y * f - y, ez = d.z * f - z, lift = ex * up.x + ey * up.y + ez * up.z + .2 * high, on = foot + ex * wx + ey * wy + ez * wz, off = Math.sqrt(Math.max(0, ex * ex + ey * ey + ez * ez - (lift - .2 * high) ** 2 - (on - foot) ** 2)), out = Math.hypot(off, on < 0 ? on * 1.6 : on);
          if (lift > 0 && out < 1.3 * long && lift < 1.5 * (.05 * high + 1.4 + .3 * out + .1 * high * Math.exp(-3 * out / long))) { n++; break; }
        }
      }
      return n >= 4;             // (some five degrees of it)
    };
    if (live) {
      const here = { x: eye.x / r0, y: eye.y / r0, z: eye.z / r0 };
      for (const fall of fallsNear(field, here, 1)) {
        // The brink, and the water on its way down: from below the one is seen, or the other. (Whoever stands upstream sees a river.)
        const dir = { x: fall.dir[0], y: fall.dir[1], z: fall.dir[2] }, brink = toward(dir, 1.5, full), { d, s } = brink, [wx, wy, wz] = fall.way, down = -(d.x * wx + d.y * wy + d.z * wz) * s;
        if (fall.high < FALLS.high || s > FALLS.reach || fall.high / s < FALLS.seen || down < fall.high * .1) continue;
        for (const share of [0, .3, .55, .8]) {
          const at = share && toward(dir, -fall.high * share, full), k = share && 8 / at.s, m = share ? { x: at.d.x + wx * k, y: at.d.y + wy * k, z: at.d.z + wz * k } : d;
          if (inside(m, .97) && run(m, (share ? at.s : s) - 14) === Infinity) { if (yield* flowing(field, fall)) add('falls', { figure: fall.high, dir }); break; }
          yield;
        }
        if (!found.has('rainbow') && bowed(fall, dir) && (yield* flowing(field, fall))) add('rainbow'); yield;
        if (found.has('falls')) break;
      }
      yield;
    }
    for (const { kind, figure, dir } of view.marks ?? []) {
      if (found.has(kind) || !MARKS[kind]) continue;
      const { d, s } = toward(dir, kind === 'peak' ? 0 : 3);
      if (s > MARKS[kind] || !(inside(d, .96) || s < 60) || s > 120 && run(d, s * .94 - 20) !== Infinity) continue;
      add(kind, { figure, dir }); yield;
    }
  }

  // ---- over it -----------------------------------------------------------------------
  const { sun, cover = 0, air, bodies = [], suns = [] } = view, high = dot(sun, up), flat = 1 - high * high, dark = high < -.17;
  // Where the ground ends below the eye, seen from up here
  const dip = -Math.acos(Math.min(1, R / Math.max(R, r0))), clear = cover < .86 || !air || floor > 12000;
  const risen = (d, size = 0) => Math.asin(Math.max(-1, Math.min(1, dot(d, up)))) + size > dip;
  if (floor < 60000 && (air || inside(sun)) && high > Math.sin(dip - 5 * RAD) && high < Math.sin(dip + 8 * RAD) && flat > .01) {
    // The sun itself, or the glow over the place where it stands
    const glow = { x: sun.x + up.x * .10, y: sun.y + up.y * .10, z: sun.z + up.z * .10 };
    if ((inside(sun, 1.12) || air && inside(glow, 1.12)) && open(glow)) add(view.morning ? 'sunrise' : 'sunset');
  }
  if (view.hidden > .25 && inside(sun) && clear) add('eclipse', { figure: Math.round(view.hidden * 100) });
  if (suns.filter((d) => inside(d) && risen(d)).length > 1) add('suns');
  yield;
  if (clear) {
    let moons = 0;
    for (const { kind, id, dir, size, lit = 1 } of bodies) {
      if (size < .0024 || lit < .06 || !inside(dir, kind === 'parent' ? 1.2 : 1) || !risen(dir, size) || !open(dir)) continue;
      if (kind === 'moon' && moons++) { found.delete('moon'); add('moons'); } else add(kind, { id });
      yield;
    }
    if (view.ring) {
      // The band stands over the equator: how much of its near edge and of its far one is in the picture
      let n = 0;
      for (let i = 0; i < 48; i++) for (const k of view.ring) {
        const a = i / 48 * 2 * Math.PI, x = Math.cos(a) * k * R - eye.x, y = -eye.y, z = Math.sin(a) * k * R - eye.z, m = 1 / Math.hypot(x, y, z), d = { x: x * m, y: y * m, z: z * m };
        if (inside(d) && risen(d)) n++;
      }
      yield; if (n >= 3) add('rings');
    }
    if (dark && cover < .5 && (!air || high < -.26)) {
      const top = { x: ahead.x + above.x * tan[1] * .7, y: ahead.y + above.y * tan[1] * .7, z: ahead.z + above.z * tan[1] * .7 }, k = 1 / Math.hypot(top.x, top.y, top.z);
      top.x *= k; top.y *= k; top.z *= k; if (dot(top, up) > .22 && open(top)) add('stars');
    }
  }
  if (view.falling && low) add(view.falling);

  // ---- from far off -------------------------------------------------------------------
  const down = { x: -eye.x / r0, y: -eye.y / r0, z: -eye.z / r0 }, wide = Math.asin(Math.min(1, R / r0));
  if (r0 > R * 1.12 && inside(down, .5) && Math.tan(Math.min(1.5, wide)) < tan[1] * 1.3 && wide > tan[1] * .11 && dot(sun, down) < .82) add('whole');
  if (giant && floor < .06 * R && dot(ahead, up) < .35) add('deck');
  for (const { kind, id } of view.extra ?? []) add(kind, { id });
  return inOrder(found.values());
}

/** All of it at once. */
export function lookNow(view) { const work = look(view); let r; do r = work.next(); while (!r.done); return r.value; }
