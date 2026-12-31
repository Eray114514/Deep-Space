// Who stands in the water, swims, drives or lands on it, piece by piece.
//
// Every frame each of them says where its limbs, wheels or hull are. What of that is
// under water goes on to the waves (webgpu/world/water-ripples.js), and what comes
// through the surface at speed throws some of it up (water-spray.js).
//
// The waves lie in a plane that touches the water under whoever is in it. Its two axes
// are carried along without turning, so that they stay put on the water.
import * as THREE from 'three';
import { RIPPLE_SIZES, RIPPLE_WRAP, MOST_BODIES } from './webgpu/world/water-ripples.js';
import { frozenOver } from './snow-depth.js';

const V = THREE.Vector3, Q = THREE.Quaternion, Y = new V(0, 1, 0);
const { clamp, smoothstep } = THREE.MathUtils;
const wrap = (x) => x - RIPPLE_WRAP * Math.floor(x / RIPPLE_WRAP);
const STAYS = [9, 22];                          // seconds that either window goes on for once nobody is in it any more
const AFAR = 1.5;                               // of its width, from where on a window begins anew

/** The water of a planet at a place: how far out it stands there, how deep, and where it goes. Null on dry land. */
export function waterAt(planet, local, out = {}) {
  if (!planet?.hasLiquid || planet.liquid !== 'water' && planet.liquid !== 'toxic') return null;
  const sea = planet.sampleWaterSurface?.(local, planet.weatherHours, { normal: false });
  if (sea?.wet && Number.isFinite(sea.surfaceRadius)) {
    out.radius = sea.surfaceRadius; out.depth = Math.max(.05, sea.waterDepth ?? sea.depth ?? 1); out.river = false; (out.flow ??= new V()).set(0, 0, 0);
    return out;
  }
  if (!planet.landform || !planet.groundAt) return null;
  const g = planet.groundAt(_d.copy(local).normalize(), planet.fullMaxFreq);
  if (!(g.rel < 0 && g.h > planet.seaLevel) || frozenOver(planet, _d, g.h)) return null;
  // as fast as the ripples on it go (streamSurface in terrain-wgsl.js)
  const sure = Math.hypot(g.fx, g.fy, g.fz) || 0, run = Math.min(.4 + 7 * Math.sqrt(Math.max(0, g.fall || 0)), 2.6) * smoothstep(sure, .1, .4);
  out.radius = planet.R + g.h; out.depth = -g.rel; out.river = true;
  (out.flow ??= new V()).set(g.fx || 0, g.fy || 0, g.fz || 0).multiplyScalar(sure > 1e-3 ? run / sure : 0);
  return out;
}

/** One piece of somebody: a rounded block, a limb or a wheel, planet-local. */
class Piece {
  constructor() { this.at = new V(); this.turn = new Q(); this.half = [0, 0, 0]; this.speed = new V(); this.ends = [new V(), new V()]; this.went = [new V(), new V()]; this.seen = -1; this.wet = 0; this.due = 0; }
}

export class WaterBodies {
  constructor() {
    this.planet = null; this.river = false; this.live = false; this.time = 0; this.frame = 0;
    this.foot = new V(); this.along = new V(1, 0, 0); this.up = new V(0, 1, 0); this.across = new V(0, 0, 1); this.turn = new Q(); this.back = new Q();
    this.x = 0; this.z = 0;                     // where on the wrapped plane the foot is
    this.windows = [0, 1].map(() => ({ middle: new V(), on: 0, idle: Infinity, water: { depth: 1, radius: 0, flow: new V(), river: false }, went: new V() }));
    this.pieces = new Map(); this.list = []; this.sprays = [];
    this.fine = []; this.wide = [];
    this.alike = 0; this.gone = [0, 0]; this.off = false;
  }

  forget() { this.planet = null; this.live = false; for (const w of this.windows) { w.on = 0; w.idle = Infinity; } this.pieces.clear(); this.list.length = 0; this.sprays.length = 0; }

  /** A new frame: nobody has said anything yet. */
  begin(planet, dt) {
    if (planet !== this.planet) { this.forget(); this.planet = planet; this.fresh = true; }
    this.dt = dt; this.time += dt; this.frame++;
    this.list.length = 0; this.sprays.length = 0;
  }

  /**
   * A piece called `name` of somebody in `water`. half: half its size without the rounding; kind 0 block or limb (along
   * its y), 1 wheel (about its x), 2 air blown down on the water. big: of a vehicle, and so in the wide window as well.
   */
  add(name, water, { at, turn, half, round, kind = 0, white = 0, share = 1, reach = 0, big = false, throws = 1, wide = false, omega = 0, top = 0 }) {
    let p = this.pieces.get(name);
    if (!p) this.pieces.set(name, p = new Piece());
    const follows = p.seen === this.frame - 1 && this.dt > 1e-5 && p.at.distanceToSquared(at) < 400;
    if (follows) { p.speed.subVectors(at, p.at).multiplyScalar(1 / this.dt); p.above = p.over; } else { p.speed.set(0, 0, 0); p.above = undefined; }
    for (let i = 0; i < 2; i++) {
      _e.set(0, i ? half[1] : -half[1], 0).applyQuaternion(turn).add(at);
      if (follows) p.went[i].subVectors(_e, p.ends[i]).multiplyScalar(1 / this.dt); else p.went[i].set(0, 0, 0);
      p.ends[i].copy(_e);
    }
    p.follows = follows; p.at.copy(at); p.turn.copy(turn); p.half[0] = half[0]; p.half[1] = half[1]; p.half[2] = half[2];
    p.round = round; p.kind = kind; p.white = white; p.share = share; p.big = big; p.throws = throws; p.top = top; p.omega = omega; p.seen = this.frame;
    p.reach = reach || Math.hypot(half[0], half[1], half[2]) + round;
    p.over = at.length() - water.radius; p.water = water; p.wide = wide;
    this.list.push(p);
    return p;
  }

  /** A limb from a to b, planet-local. */
  limb(name, water, a, b, round, more = {}) {
    _w.subVectors(b, a); const long = _w.length();
    _t.setFromUnitVectors(Y, long > 1e-4 ? _w.multiplyScalar(1 / long) : _w.copy(Y));
    return this.add(name, water, { ...more, at: _m.addVectors(a, b).multiplyScalar(.5), turn: _t, half: [0, long / 2, 0], round });
  }

  // Bring the plane along to where that is now
  #follow(place) {
    _up.copy(place).normalize();
    if (this.fresh || this.foot.distanceToSquared(place) > 1e8) {
      this.fresh = false;
      this.along.crossVectors(Math.abs(_up.y) < .92 ? Y : _v.set(1, 0, 0), _up).normalize();
      this.across.crossVectors(this.along, _up).normalize();
      this.x = wrap(place.dot(this.along)); this.z = wrap(place.dot(this.across));
    } else {
      _v.subVectors(place, this.foot);
      this.along.addScaledVector(_up, -this.along.dot(_up)).normalize();
      this.across.crossVectors(this.along, _up).normalize();
      this.x = wrap(this.x + _v.dot(this.along)); this.z = wrap(this.z + _v.dot(this.across));
    }
    this.foot.copy(place); this.up.copy(_up);
    this.turn.setFromRotationMatrix(_b.makeBasis(this.along, this.up, this.across)); this.back.copy(this.turn).invert();
  }

  /**
   * Everybody has spoken. centre: who the fine window goes with, vehicle: who the wide one does; either
   * { at, speed, water } or null. Moves the water by one frame.
   */
  end(ripples, { centre = null, vehicle = null, gravity = 9.81 }) {
    const { dt, windows } = this, goes = [centre, vehicle];
    const lead = centre || vehicle || (windows[0].idle < STAYS[0] ? windows[0] : windows[1].idle < STAYS[1] ? windows[1] : null);
    if (!lead || this.off) { for (const w of windows) { w.on = 0; w.idle = Infinity; } this.live = false; return; }
    this.river = lead.water.river;
    // (what is left of a wake on the other side of the planet is let go)
    const place = lead.at || lead.middle; for (const w of windows) if (w.idle < Infinity && w.middle.distanceToSquared(place) > 4e6) { w.on = 0; w.idle = Infinity; }
    this.#follow(place);
    this.live = false;
    this.gone[0] = wrap(this.gone[0] + lead.water.flow.dot(this.along) * dt); this.gone[1] = wrap(this.gone[1] + lead.water.flow.dot(this.across) * dt);
    // A car is in both windows: the wide one leaves it to the fine one there
    const both = this.list.some((p) => p.big && !p.wide) && goes[0] && goes[1] && goes[0].at.distanceTo(goes[1].at) < 9;
    this.alike += clamp((both ? 1 : goes[1] ? 0 : this.alike) - this.alike, -dt * 3, dt * 3);
    for (let i = 0; i < 2; i++) {
      const w = windows[i], who = goes[i], size = RIPPLE_SIZES[i];
      if (who && who.water.river === this.river) {
        // somewhat ahead of where they have been: what they leave behind them is what there is to see
        _v.copy(who.speed).addScaledVector(this.up, -who.speed.dot(this.up)); const v = _v.length();
        _v.multiplyScalar(-size * .20 * smoothstep(v, .5, i ? 16 : 5) / Math.max(v, .1));
        w.went.lerp(_v, 1 - Math.exp(-dt * .9));
        _w.copy(who.at).add(w.went);
        // (nobody travels this fast: whoever has been put down somewhere else leaves the old water behind)
        const moved = w.middle.distanceTo(_w), carried = moved > Math.max(size * .08, dt * 90);
        if (!(w.idle < STAYS[i]) || carried || moved > size * AFAR) { ripples.forget(i); w.on = 0; w.went.set(0, 0, 0); _w.copy(who.at); }
        w.middle.copy(_w); w.idle = 0;
        w.water.depth = who.water.depth; w.water.river = who.water.river; w.water.radius = who.water.radius; w.water.flow.lerp(who.water.flow, w.on ? 1 - Math.exp(-dt * 2) : 1);
      } else w.idle += dt;
      if (!(w.idle < STAYS[i])) { w.on = 0; continue; }
      const want = Math.min(1, (STAYS[i] - w.idle) / (STAYS[i] * .3));
      w.on = Math.min(want, w.on + dt * 4);
      const bodies = i ? this.wide : this.fine; bodies.length = 0;
      _v.subVectors(w.middle, this.foot); const mx = _v.dot(this.along), mz = _v.dot(this.across);
      for (const p of this.list) {
        if ((i ? !p.big : p.wide) || p.over - p.reach > .02 && p.kind !== 2) continue;
        _w.subVectors(p.at, this.foot); const x = _w.dot(this.along) - mx, z = _w.dot(this.across) - mz;
        if (Math.max(Math.abs(x), Math.abs(z)) - p.reach > size * .46) continue;
        p.shape ??= { turn: new Q() };
        const s = bodies.length < MOST_BODIES ? p.shape : null; if (!s) break;
        s.x = x; s.y = p.over; s.z = z; s.round = p.round; s.turn.copy(this.back).multiply(p.turn); s.half = p.half; s.kind = p.kind;
        s.white = p.white; s.share = p.share; s.reach = p.reach; s.top = p.top;
        bodies.push(s);
      }
      const flow = w.water.flow;
      // (it is the salt that lets bubbles live long)
      if (dt > 0) ripples.step(i, { dt, time: this.time, gravity, keep: this.river ? (i ? 2.2 : .9) : null, depth: w.water.depth, flow: [flow.dot(this.along), flow.dot(this.across)], middle: [this.x + mx, this.z + mz], bodies });
      w.x = mx; w.z = mz; this.live = true;
    }
    if (this.frame % 240 === 0) for (const [name, p] of this.pieces) if (p.seen < this.frame - 240) this.pieces.delete(name);
  }

  /** For whoever draws the water, measured from `origin` (planet-local). */
  seenFrom(origin, e, n, at, on, run) {
    _v.subVectors(origin, this.foot); const x = _v.dot(this.along), z = _v.dot(this.across), [a, b] = this.windows;
    e.set(this.along.x, this.along.y, this.along.z, wrap(this.x + x)); n.set(this.across.x, this.across.y, this.across.z, wrap(this.z + z));
    at.set((a.x || 0) - x, (a.z || 0) - z, (b.x || 0) - x, (b.z || 0) - z);
    on.set(a.on, b.on, this.alike, 0); run.set(this.gone[0], this.gone[1], 0, 0);
  }
}
const _e = new V(), _d = new V(), _v = new V(), _w = new V(), _m = new V(), _up = new V(), _t = new Q(), _b = new THREE.Matrix4();

export const waterBodies = new WaterBodies();

/* ---- who they are */

const pt = Array.from({ length: 16 }, () => new V());
const LIMBS = [
  // from, to, how thick, how much water it throws
  ['shin', 'knee', 'ankle', .064, 1], ['thigh', 'hip', 'knee', .088, 1], ['foot', 'ankle', 'toe', .056, 1.2],
  ['arm', 'shoulder', 'elbow', .056, .8], ['fore', 'elbow', 'wrist', .047, 1.2], ['hand', 'wrist', 'tip', .042, 1.6],
];
const joint = { knee: [0, 1], ankle: [2, 3], hip: [4, 5], toe: [6, 7], shoulder: [8, 9], elbow: [10, 11], wrist: [12, 13], tip: [14, 15] };

/**
 * The one on foot. rig: as it stands this frame (surface/explorer/rig.js); place: from its space to the planet's.
 */
export function stirWalker(bodies, name, rig, place, water, speed) {
  const at = rig.at, set = (key, i, from) => place(from, pt[joint[key][i]]);
  for (let i = 0; i < 2; i++) {
    set('knee', i, at.knee[i]); set('ankle', i, at.ankle[i]); set('hip', i, at.hip[i]); set('shoulder', i, at.shoulder[i]); set('elbow', i, at.elbow[i]); set('wrist', i, at.wrist[i]);
    place(_p.set(0, -.075, -.17).applyQuaternion(rig.turn.foot[i]).add(at.ankle[i]), pt[joint.toe[i]]);
    _p.subVectors(at.wrist[i], at.elbow[i]).normalize().multiplyScalar(.15).add(at.wrist[i]); place(_p, pt[joint.tip[i]]);
  }
  for (const [part, from, to, thick, throws] of LIMBS) for (let i = 0; i < 2; i++) {
    const a = pt[joint[from][i]], b = pt[joint[to][i]], low = Math.min(a.length(), b.length()) - thick - water.radius;
    if (low > .5) continue;
    const p = bodies.limb(name + part + i, water, a, b, thick, { throws, share: .8 }), v = relative(p, water);
    p.white = .60 * smoothstep(v, 1.1, 3.4); p.top = piles(v);
  }
  place(at.pelvis, _a); place(at.chest, _c);
  if (Math.min(_a.length(), _c.length()) - .3 < water.radius) {
    const p = bodies.limb(name + 'trunk', water, _a, _c, .165, { throws: .6, share: .5 }), v = relative(p, water); p.white = .45 * smoothstep(v, 1.2, 3.4); p.top = piles(v);
    place(at.head, _a); const h = bodies.limb(name + 'head', water, _a, _c.copy(_a).addScaledVector(_d.copy(_a).normalize(), .08), .135, { throws: .5, share: .4 }), u = relative(h, water); h.white = .4 * smoothstep(u, 1.4, 3.6); h.top = piles(u);
  }
  return speed;
}
/** How high water stands up before what goes through it so fast. */
const piles = (v, most = .17) => Math.min(most, .010 + .62 * v * v / 19.6);
/** How fast it goes through the water there. */
const relative = (p, water) => _d.copy(p.speed).sub(water.flow).length();
const _p = new V(), _a = new V(), _c = new V(), _q = new Q(), _r = new V(), _s = new V();

/** ARGALI: the tub and its six wheels. */
export function stirRover(bodies, rover, water) {
  const { chassis, patch } = rover, q = _q.copy(patch.turn).multiply(chassis.quaternion).clone(), v = chassis.velocity.length();
  const put = (x, y, z, out) => patch.toLocal(_r.set(x, y, z).applyQuaternion(chassis.quaternion).add(chassis.position).addScaledVector(chassis.velocity, chassis.asleep ? 0 : chassis.spare), out);
  bodies.add('rover-tub', water, { at: put(0, .98, -.05, _a), turn: q, half: [.92, .22, 2.65], round: .32, big: true, share: .55, white: .40 * smoothstep(v, 1.5, 6), throws: .55, top: .05 + piles(v, .42) });
  chassis.wheels.forEach((w, i) => {
    const turn = _s2.copy(q).multiply(_t2.setFromAxisAngle(Y, -w.angle));
    bodies.add('rover-wheel' + i, water, { at: put(w.x, .62 + w.q, w.z, _a), turn, half: [.10, .54, .54], round: .08, kind: 1, big: true, share: .5,
      white: .62 * smoothstep(Math.max(v, Math.abs(w.omega) * .62), 1, 6), throws: 1, omega: w.omega, top: .04 + piles(v, .36) });
  });
}
const _s2 = new Q(), _t2 = new Q();

/** A hull that is let down on the water: slices of the shape that things knock against (ship-collision.js). */
export function hullSlices(grid, line, slices = 12) {
  const out = []; if (!grid) return out;
  const { minX, minZ, step, nx, nz, minY } = grid; let first = nz, last = -1; const deep = line + .25;
  const row = (iz) => { let a = nx, b = -1, y = Infinity; for (let ix = 0; ix < nx; ix++) { const v = minY[iz * nx + ix]; if (v < deep) { a = Math.min(a, ix); b = ix; y = Math.min(y, v); } } return b < 0 ? null : [a, b, y]; };
  for (let iz = 0; iz < nz; iz++) if (row(iz)) { first = Math.min(first, iz); last = iz; }
  if (last < first) return out;
  const each = Math.max(1, Math.ceil((last - first + 1) / slices));
  for (let s = first; s <= last; s += each) {
    let a = 0, b = 0, y = 0, n = 0;
    for (let iz = s; iz < Math.min(last + 1, s + each); iz++) { const r = row(iz); if (r) { a += r[0]; b += r[1]; y += r[2]; n++; } }
    if (!n) continue; a /= n; b /= n; y /= n;
    const e = Math.min(last + 1, s + each), wide = Math.max(step, (b - a + 1) * step), long = (e - s) * step, top = line + 1.6;
    out.push({ x: minX + ((a + b) / 2) * step, y: (y + top) / 2, z: minZ + (s + e - 1) / 2 * step, half: [Math.max(.05, wide / 2 - .5), Math.max(.05, (top - y) / 2 - .5), Math.max(.05, long / 2 - .1)], round: .5 });
  }
  return out;
}
