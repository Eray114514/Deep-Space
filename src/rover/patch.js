// The piece of a planet ARGALI rides on, laid out flat for its springs: a frame
// that stands on the ground under it, and what is there to stand on, to run into
// and to float in. It is laid afresh every few dozen metres, so the bend of the
// world never shows.
import * as THREE from 'three';
import { topAt } from '../rock-surface.js';
import { groundUnder } from '../tread-ground.js';
import { WHEEL_SINKS, frozenOver, snowHeld, snowSink } from '../snow-depth.js';
import { SNAP } from '../vegetation/tree-strikes.js';
import { ShipContact } from './ship-contact.js';

const CELL = .25, SIDE = 64;                       // heights are kept for sixteen metres about it
export const RELAY = 40;                          // how far it may go before the frame is laid again
const REACH = [13, 15], SHARE = 8;                // crossings each way of the car that follow the drawn land, and frames to a round of them
const HOLD = { snow: .62, dust: .86, wet: .72, dry: .92, rock: 1 };

// The top of a scanned stone between the squares it was measured on: a wheel feels every edge of a stair.
function skin(grid, x, z) {
  const c = grid.cell, u = (x - grid.x0) / c - .5, v = (z - grid.z0) / c - .5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
  const at = (di, dj) => topAt(grid, grid.x0 + (i + di + .5) * c, grid.z0 + (j + dj + .5) * c);
  const n = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
  let low = Infinity;
  for (const h of n) if (h > -1e6) low = Math.min(low, h);
  if (low === Infinity) return -Infinity;
  for (let k = 0; k < 4; k++) if (!(n[k] > -1e6)) n[k] = low - c;
  return (n[0] + (n[1] - n[0]) * a) * (1 - b) + (n[2] + (n[3] - n[2]) * a) * b;
}

const _seen = { cellSize: 0 };
const _d = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

export class GroundPatch {
  /** rocks: RockField, trees: the far flora with its field, struck: what became of trees that were hit. */
  constructor({ rocks = null, trees = null, struck = null, side = SIDE } = {}) {
    Object.assign(this, { rocks, flora: trees, struck, side, mask: side - 1 });
    this.origin = new THREE.Vector3();             // planet-local
    this.turn = new THREE.Quaternion();            // patch axes in the planet's
    this.back = new THREE.Quaternion();
    this.keys = new Int32Array(side * side * 2).fill(0x7fffffff);
    this.high = new Float64Array(side * side);
    this.drawn = new Float64Array(side * side);     // how far over it the land is drawn there
    this.bed = new Uint8Array(side * side);          // under a river: what is drawn there is not looked at
    this.turnOf = 0;
    this.lift = 0; this.lifting = 0;                 // how far the whole of it is raised to land that is still drawn roughly, and how fast
    this.heaved = 0;                                 // how far that has just moved all of it: it is the picture that moves, and whoever stands there goes with it
    this.soft = 0; this.softTo = NaN;                // how far wheels go into snow here
    this.trunks = [];
    this.shipContact = new ShipContact();
    this.logs = [];
    this.stones = [];
    this.walls = [];
    this.waterTilt = { x: 0, z: 0 };
    this.level = -Infinity;
    this.hold = 1;
    this.kind = 'dry';
    this.asked = new THREE.Vector3(1e9, 0, 0);
  }

  /** Stands the frame on the ground at a planet-local place; `ahead`: planet-local, where its -Z shall look. */
  lay(planet, at, ahead = null) {
    this.planet = planet;
    const up = _d.copy(at).normalize();
    this.base = planet.surfaceRadius(up);
    this.origin.copy(up).multiplyScalar(this.base);
    if (ahead) _v.copy(ahead).projectOnPlane(up); else _v.set(0, 0, -1).applyQuaternion(this.turn).projectOnPlane(up);
    if (_v.lengthSq() < 1e-6) _v.set(up.y, -up.x, 0);
    if (_v.lengthSq() < 1e-6) _v.set(1, 0, 0);
    _v.normalize().negate();
    _w.crossVectors(up, _v);
    this.turn.setFromRotationMatrix(_m.makeBasis(_w, up, _v));
    this.back.copy(this.turn).invert();
    this.keys.fill(0x7fffffff);
    this.softTo = NaN;
    this.asked.set(1e9, 0, 0);
    this.trunks.length = 0;
    this.shipContact.active = false;
    this.shipContact.escape.setScalar(0);
  }

  toLocal(p, out) { return out.copy(p).applyQuaternion(this.turn).add(this.origin); }
  toPatch(local, out) { return out.copy(local).sub(this.origin).applyQuaternion(this.back); }

  /** The bare land, on the crossing (ix, iz) of the net. */
  node(ix, iz) {
    const { keys, side, mask } = this, k = (iz & mask) * side + (ix & mask);
    if (keys[2 * k] !== ix || keys[2 * k + 1] !== iz) {
      keys[2 * k] = ix; keys[2 * k + 1] = iz;
      this.high[k] = this.land(ix * CELL, iz * CELL);
      this.bed[k] = this.wet ? 1 : 0;
      this.drawn[k] = this.wet ? 0 : this.over(ix * CELL, iz * CELL, this.high[k]);
    }
    return this.high[k] + this.drawn[k];
  }

  /** What is drawn is triangles, a hand's breadth off the land where it is rough: the wheels keep to what is seen. */
  over(x, z, high) {
    const { planet } = this;
    if (!planet.lod?.renderedRadiusAt) return 0;
    const r = planet.lod.renderedRadiusAt(_d.set(x, 0, z).applyQuaternion(this.turn).add(this.origin).normalize(), _seen);
    this.rough = 0;
    if (r == null) return 0;
    const over = Math.sqrt(Math.max(0, r * r - x * x - z * z)) - this.base - high;
    // (one that is still metres off is about to be split: the land itself is the better guess, see #raise)
    if (_seen.cellSize <= 6 && Math.abs(over) < .9) return over;
    if (Math.abs(over) > .25 && Math.abs(over) < 6) this.rough = over;
    return 0;
  }

  /**
   * The triangles are split and joined as the eye moves: some of the crossings round the car are asked again each frame.
   * look: only tell how far off the ones under a parked car have got.
   */
  follow(x, z, look = false, dt = 0) {
    let off = 0, about = 0, sum = 0, most = -Infinity;
    const ci = Math.round(x / CELL), cj = Math.round(z / CELL), wide = 2 * REACH[0] + 1, all = wide * (2 * REACH[1] + 1), { keys, side, mask } = this;
    this.turnOf = (this.turnOf + 1) % SHARE;
    for (let n = this.turnOf; n < all; n += SHARE) {
      const ix = ci - REACH[0] + n % wide, iz = cj - REACH[1] + Math.floor(n / wide), k = (iz & mask) * side + (ix & mask);
      if (this.bed[k] || keys[2 * k] !== ix || keys[2 * k + 1] !== iz) continue;
      const near = Math.abs(ix * CELL - x) < 3.4 && Math.abs(iz * CELL - z) < 3.4;
      if (look && !near) continue;
      const miss = this.over(ix * CELL, iz * CELL, this.high[k]) - this.drawn[k], step = Math.max(.02, .2 * Math.abs(miss));
      if (near) { off = Math.max(off, Math.abs(miss)); about++; sum += this.rough; most = Math.max(most, this.rough); }
      if (!look) this.drawn[k] += Math.min(step, Math.max(-step, miss));
    }
    const raise = about ? (sum / about + most) / 2 : 0;
    if (look) return Math.abs(this.lift) > .02 && !raise ? Math.max(off, Math.abs(this.lift)) : off;
    this.#raise(raise, dt);
    return off;
  }

  /**
   * Whoever drives faster than the land is split, or on a slow machine, comes upon triangles that lie metres off it:
   * the ground would stand in the cab. All of the patch goes to them then, evenly, and back when they are split.
   */
  #raise(to, dt) {
    if (dt > 0 && this.softTo >= 0) this.soft += (this.softTo - this.soft) * (1 - Math.exp(-3 * dt));
    this.heaved = 0;
    const was = this.lift;
    if (!(dt > 0) || !to && Math.abs(this.lift) < 1e-3) { if (dt > 0) this.lift = this.lifting = 0; return; }
    for (let left = Math.min(dt, .2); left > 1e-6; left -= 1 / 60) {
      const t = Math.min(left, 1 / 60);
      this.lifting += (90 * (to - this.lift) - 19 * this.lifting) * t;
      this.lift += this.lifting * t;
    }
    this.heaved = this.lift - was;
  }

  /** How far under water so deep it stands: on the bed. */
  wades(deep) { return deep; }

  land(x, z) {
    const { planet } = this;
    const dir = _d.set(x, 0, z).applyQuaternion(this.turn).add(this.origin).normalize();
    let r;
    this.wet = false;
    if (planet.landform && planet.hasLiquid && planet.groundAt && planet.liquid !== 'lava') {
      const g = planet.groundAt(dir, planet.fullMaxFreq);
      // a river tells of its surface; its bed is what there is to stand on, unless it is frozen over
      this.wet = g.rel < 0 && g.h > planet.seaLevel && !frozenOver(planet, dir, g.h);
      r = planet.R + g.h - (this.wet ? this.wades(-g.rel) : 0);
    } else r = planet.R + planet.height(dir, planet.fullMaxFreq);
    return Math.sqrt(Math.max(0, r * r - x * x - z * z)) - this.base;
  }

  height(x, z) {
    const u = x / CELL, v = z / CELL, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    const n00 = this.node(i, j), n10 = this.node(i + 1, j), n01 = this.node(i, j + 1), n11 = this.node(i + 1, j + 1);
    let h = (n00 + (n10 - n00) * a) * (1 - b) + (n01 + (n11 - n01) * a) * b + this.lift - this.soft;
    for (const s of this.stones) { const top = this.stone(s, x, z, h); if (top > 0 && top < 9) h += top; }
    let limbs = 0;
    for (const l of this.logs) {
      const dx = x - l.x, dz = z - l.z, t = Math.min(l.long, Math.max(0, dx * l.dx + dz * l.dz)), ex = dx - t * l.dx, ez = dz - t * l.dz, r = l.r * (1.05 - .62 * t / l.long) * l.down, d = ex * ex + ez * ez;
      if (d >= r * r) {
        // the limbs beside it crack and give, and she jolts over them
        if (this.thicket > 0 && l.down > .9) {
          const u = dx * l.dx + dz * l.dz;
          if (u > l.limbs && u < l.far && d < l.crown * l.crown) limbs = Math.max(limbs, .035 + .035 * Math.sin(x * 7.3 + 2 * Math.sin(z * 3.1)) * Math.sin(z * 6.7 + 1.3 * Math.sin(x * 4.3)));
        }
        continue;
      }
      // (one that is propped up, on its own limbs or on the car, is not stood on)
      const top = l.y + t * l.dy - l.r * (1 - l.down) + Math.sqrt(r * r - d) - h;
      if (top > 0 && top < 2 * l.r + .12) { h += top; limbs = 0; }
    }
    h += limbs;
    for (const w of this.walls) {
      const dx = x - w.x, dz = z - w.z;
      if (dx * dx + dz * dz < w.reach) h = Math.max(h, w.y);
    }
    return h;
  }

  /** How far the top of a stone is over height h there. */
  stone(s, x, z, h) {
    const dx = x - s.x, dz = z - s.z;
    if (dx * dx + dz * dz > s.reach) return -Infinity;
    _v.set(dx, h - s.y, dz).applyQuaternion(s.into);
    return skin(s.grid, _v.x / s.wide, _v.z / s.wide) * s.tall - _v.y;
  }

  /** How far what rides here goes into snow a boot sinks `whole` in. */
  sinks(whole) { return whole * WHEEL_SINKS; }

  water(x, z) { return this.level + this.waterTilt.x * (x - this.asked.x) + this.waterTilt.z * (z - this.asked.z); }
  grip() { return this.hold; }

  /** What stands about (x, z) now; once a frame, before the springs ask. */
  gather(x, y, z, ship = null, dt = 0) {
    const { planet } = this, at = this.toLocal(_w.set(x, y, z), new THREE.Vector3());
    this.shipContact.bind(this, ship, at);
    this.follow(x, z, false, dt);
    this.stones.length = 0;
    if (this.rocks?.planet === planet) for (const rock of this.rocks.close) {
      const reach = rock.reach;
      _v.copy(rock.root).sub(at);
      if (_v.lengthSq() > (reach + 5.5) ** 2) continue;
      const p = this.toPatch(rock.root, new THREE.Vector3());
      this.stones.push({ x: p.x, y: p.y, z: p.z, reach: reach * reach, grid: rock.asset.about.grid, wide: rock.scale, tall: rock.tall,
        into: _q.copy(rock.inverse).multiply(this.turn).clone() });
    }
    // stems that lie are driven over, if they are not too thick for the wheels
    this.logs.length = 0;
    this.thicket = this.struck?.thicket || 0;
    if (this.struck?.count && this.flora?.planet === planet) for (const log of this.struck.logsNear(at)) {
      if (!log.down || log.radius < .04) continue;
      const a = this.toPatch(log.basePos, new THREE.Vector3()), b = this.toPatch(log.tipPos, _w).sub(a), flat = Math.hypot(b.x, b.z);
      if (flat < 1) continue;
      this.logs.push({ x: a.x, y: a.y, z: a.z, dx: b.x / flat, dy: b.y / flat, dz: b.z / flat, long: flat * (log.kind === SNAP ? .5 : .64), far: flat, r: log.radius, down: log.down, limbs: log.kind === SNAP ? log.base * .5 : log.base, crown: log.crown * .7 });
    }
    // the great walls beside a cliff: too steep to be ground, so a handful of looks round the hull will do
    this.walls.length = 0;
    if (this.rocks?.walls?.near?.length) for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6, r = i & 1 ? 2.2 : 3.9, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, py = this.bare(px, pz);
      const over = this.rocks.cliffHeight(planet, this.toLocal(_v.set(px, py, pz), new THREE.Vector3()));
      if (over > .3 && over < 200) this.walls.push({ x: px, z: pz, y: py + over, reach: 1.1 });
    }
    if (this.asked.distanceToSquared(_v.set(x, 0, z)) < .6 && this.trunks.age-- > 0) return;
    this.asked.set(x, 0, z);
    this.sea(at);
    this.stems(at);
    this.trunks.age = 40;
    const under = groundUnder(planet, _d.copy(at).normalize()); let g = under.ground;
    // (what has shed its snow is rock)
    if (g === 'snow' && snowHeld(planet, _d, Math.hypot(this.bare(x + 1, z) - this.bare(x - 1, z), this.bare(x, z + 1) - this.bare(x, z - 1)) / 2) < .12) g = null;
    this.kind = g === 'snow' ? 'snow' : g === 'dust' ? 'dust' : typeof g === 'number' && g > .5 ? 'wet' : g == null ? 'rock' : 'dry';
    this.under = g;
    const sinks = g === 'snow' ? this.sinks(snowSink(planet, _d, planet.height(_d, planet.fullMaxFreq))) : 0;
    if (!(this.softTo >= 0)) this.soft = sinks;
    this.softTo = sinks;
    this.rise = under.rise;
    this.hold = HOLD[this.kind];
  }

  bare(x, z) { return this.node(Math.round(x / CELL), Math.round(z / CELL)); }

  sea(at) {
    const { planet } = this;
    this.level = -Infinity;
    if (!planet.hasLiquid) return;
    this.waterTilt.x = -this.asked.x / this.base; this.waterTilt.z = -this.asked.z / this.base;
    const flat = (r) => Math.sqrt(Math.max(0, r * r - this.asked.x ** 2 - this.asked.z ** 2)) - this.base;
    const live = planet.sampleWaterSurface?.(at, planet.weatherHours, { normal: false });
    if (live?.wet && Number.isFinite(live.surfaceRadius)) { this.level = flat(live.surfaceRadius); return; }
    if (planet.landform && planet.groundAt) {
      const g = planet.groundAt(_d.copy(at).normalize(), planet.fullMaxFreq);
      if (g.rel < 0 && g.h > planet.seaLevel && !frozenOver(planet, _d, g.h)) this.level = flat(planet.R + g.h);
    }
  }

  stems(at) {
    const { planet, flora, struck } = this, held = this.trunks.filter((t) => t.leant > 0 || (t.given && !t.gone));
    this.trunks.length = 0;
    const add = (local, r, plant) => { const p = this.toPatch(local, _w); const was = plant && held.find((t) => t.plant.id === plant.id); this.trunks.push(was ? Object.assign(was, { x: p.x, z: p.z }) : { x: p.x, z: p.z, r, plant, leant: 0 }); };
    if (flora?.field?.nearby && flora.planet === planet && flora.field.cells?.length) {
      const kinds = flora.speciesForField(planet);
      for (const plant of flora.field.nearby(at, 9, 1, flora.density)) {
        const pose = struck?.poseOf(plant.id);
        // of what went over there is nothing left to hit, of what broke the stump, if it is taller than she is off the ground
        if (pose && !held.some((t) => t.given && t.plant.id === plant.id) && !(pose.kind === SNAP && pose.broke > .5 && pose.a.rest[0] * plant.up.x + pose.a.rest[1] * plant.up.y + pose.a.rest[2] * plant.up.z > .6)) continue;
        const r = (kinds[plant.species]?.trunkRadius ?? .3) * plant.width;
        // brushwood gives way under six wheels
        if (r > .075) add(plant.root, r, plant);
      }
    }
  }
}
