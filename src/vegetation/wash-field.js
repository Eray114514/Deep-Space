// What a ship does to the plants under it and around it.
//
// Its wind: every patch of two metres leans before the air that runs out along
// the ground, is thrown about by the gusts in it, and gets up again in its own
// time when that stops. Nothing here is a picture of flattened grass: each patch
// is a stem on a spring, and a meadow after a landing stands as it stood before.
//
// Its hull: how high its underside is. That is all the height a plant under it
// has, for as long as it is there.
//
// The wind along the ground by its distance from the jets is that of the dust it
// raises (landing-wash.js). Both go to the plants' shaders as one small texture:
//   left    64 x 64 patches, LEAN_CELL metres each, about `centre` on the axes
//           `right` and `aft`: how far they lean along the two (radians), how hard
//           they shake (0..1)
//   right   64 x 64, HULL_CELL metres each, in the hull's own frame: the height of its
//           underside there, and past its outline how high a plant may stand beside it
import * as THREE from 'three';
import { HULL_LOFT, wingEdge, HULL_WING } from './ship-hull-shape.js';

export const WASH_SIDE = 64, LEAN_CELL = 2.25, HULL_CELL = 0.75;
export const OPEN = 99;                          // where there is no hull
export const BESIDE = 1.5;                       // metres of height a plant has for every metre it stands off a hull
const CELLS = WASH_SIDE * WASH_SIDE, HALF = WASH_SIDE / 2, STEP = 1 / 60;
const JET = 60, SPREAD = 9;                      // m/s under the hull and how soon that fans out (landing-wash.js)
const MOST = 1.35, BENDS = 14;                   // radians a stem can be laid over, and the wind (m/s) that does two thirds of it
const FOLLOW = 3.5 * LEAN_CELL;                  // the jets may wander that far before the field moves after them

const _v = new THREE.Vector3(), _up = new THREE.Vector3();
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;

// Smooth noise, -1..1, the same on every machine.
const PLACE = new Uint8Array(512), VALUE = new Float32Array(256);
{
  let s = 0x2f6b1d; const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const order = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (let i = 0; i < 512; i++) PLACE[i] = order[i & 255];
  for (let i = 0; i < 256; i++) VALUE[i] = next() * 2 - 1;
}
function noise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let u = x - ix, v = y - iy, w = z - iz; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); w *= w * (3 - 2 * w);
  const X = ix & 255, Y = iy & 255, Z = iz & 255;
  const a = PLACE[X] + Y, b = PLACE[(X + 1) & 255] + Y;
  const at = (k, dz) => VALUE[PLACE[(PLACE[k & 255] + Z + dz) & 255]];
  return mix(mix(mix(at(a, 0), at(b, 0), u), mix(at(a + 1, 0), at(b + 1, 0), u), v),
    mix(mix(at(a, 1), at(b, 1), u), mix(at(a + 1, 1), at(b + 1, 1), u), v), w);
}

// the underside of the hull over (x, z) of its own frame, Infinity past its outline
export function hullUnderside(x, z) {
  const n = HULL_LOFT.length; let low = Infinity;
  if (z >= HULL_LOFT[0][0] && z <= HULL_LOFT[n - 1][0]) {
    let i = 0; while (i < n - 2 && z > HULL_LOFT[i + 1][0]) i++;
    const p = HULL_LOFT[i], q = HULL_LOFT[i + 1], t = (z - p[0]) / (q[0] - p[0]), across = x / mix(p[1], q[1], t);
    if (Math.abs(across) < 1) low = mix(p[4], q[4], t) - mix(p[3], q[3], t) * Math.sqrt(1 - across * across);
  }
  return wingEdge(x, z, null) < 0 ? Math.min(low, HULL_WING.low) : low;
}

// The same for every cell, without a step in it: a bush that stands half under the edge of a
// wing is bowed the more the nearer it comes, and has no leaf pulled out between the two.
export function roomBeside() {
  const low = new Float32Array(CELLS), at = (i, j) => (i < 0 || j < 0 || i >= WASH_SIDE || j >= WASH_SIDE ? OPEN : low[j * WASH_SIDE + i]);
  for (let k = 0; k < CELLS; k++) low[k] = Math.min(OPEN, hullUnderside((k % WASH_SIDE + 0.5 - HALF) * HULL_CELL, (Math.floor(k / WASH_SIDE) + 0.5 - HALF) * HULL_CELL));
  const on = BESIDE * HULL_CELL, over = on * Math.SQRT2;
  // once down and once up again brings every cell the lowest way to it
  for (let turn = 0; turn < 2; turn++) for (const s of [1, -1]) for (let n = 0; n < CELLS; n++) {
    const k = s > 0 ? n : CELLS - 1 - n, i = k % WASH_SIDE, j = (k - i) / WASH_SIDE;
    low[k] = Math.min(low[k], at(i - s, j) + on, at(i, j - s) + on, at(i - s, j - s) + over, at(i + s, j - s) + over);
  }
  return low;
}

export class WashField {
  constructor() {
    this.data = new Float32Array(CELLS * 2 * 4);
    const t = this.texture = new THREE.DataTexture(this.data, WASH_SIDE * 2, WASH_SIDE, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.name = 'ship-wash'; t.needsUpdate = true;
    this.centre = new THREE.Vector3(); this.right = new THREE.Vector3(1, 0, 0); this.aft = new THREE.Vector3(0, 0, 1);
    this.lean = new Float32Array(CELLS * 2); this.speed = new Float32Array(CELLS * 2); this.rest = new Float32Array(CELLS * 2); this.aim = new Float32Array(CELLS * 3);
    // no two patches swing alike
    this.quick = new Float32Array(CELLS).map((_, i) => 6.5 + 3 * (0.5 + 0.5 * VALUE[(i * 97 + (i >> 6) * 31) & 255]));
    this.source = { at: new THREE.Vector3(), wind: null, cell: 2, push: 0, on: false };
    this.hull = { at: new THREE.Vector3(), right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), aft: new THREE.Vector3(0, 0, 1), lift: OPEN, tipZ: 0, tipY: 0, on: false, stood: false };
    const room = roomBeside();
    for (let k = 0; k < CELLS; k++) this.data[(Math.floor(k / WASH_SIDE) * WASH_SIDE * 2 + WASH_SIDE + k % WASH_SIDE) * 4] = room[k];
    this.clear();
  }

  clear() {
    for (const a of [this.lean, this.speed, this.rest, this.aim]) a.fill(0);
    this.source.on = false; this.hull.on = this.hull.stood = false; this.hull.lift = OPEN;
    this.active = false; this.held = 0; this.run = 0; this.turn = 0;
    for (let j = 0; j < WASH_SIDE; j++) for (let i = 0; i < WASH_SIDE; i++) {
      const o = (j * WASH_SIDE * 2 + i) * 4; this.data.fill(0, o, o + 4);
    }
    this.texture.needsUpdate = true;
  }

  /**
   * This frame's wind over the ground. `at`: planet-local, under the jets. `flow`: a WashFlow whose
   * wind[] is followed as it is, or else `push`, 0..1 of what holds the ship up.
   */
  blow(at, flow, push = flow?.push ?? 0) {
    const s = this.source; s.at.copy(at); s.wind = flow?.wind || null; s.push = push; s.on = true;
  }

  /** A ship is to stand at `at` (its own origin, planet-local) turned by `turn`. */
  settle(at, turn) {
    const h = this.hull; h.at.copy(at); h.right.set(1, 0, 0).applyQuaternion(turn); h.up.set(0, 1, 0).applyQuaternion(turn); h.aft.set(0, 0, 1).applyQuaternion(turn);
    h.on = true; h.lift = OPEN; h.stood = false;
  }

  /** Where the hull is now, and the lip of its ramp in its own frame ({y, z}). Returns whether that says anything new. */
  follow(at, tip) {
    const h = this.hull; if (!h.on) return false;
    let lift = OPEN;
    if (at) { _v.copy(at).sub(h.at); const rise = _v.dot(h.up); if (rise < 30 && _v.lengthSq() - rise * rise < 9) lift = Math.max(0, rise); }
    const y = tip ? tip.y : 0, z = tip ? tip.z : 0;
    if (Math.abs(lift - h.lift) < 5e-3 && Math.abs(y - h.tipY) < 5e-3 && Math.abs(z - h.tipZ) < 5e-3) return false;
    h.lift = lift; h.tipY = y; h.tipZ = z; if (lift < 0.05) h.stood = true; return true;
  }

  #place(at) {
    _up.copy(at).normalize();
    this.centre.copy(at);
    if (Math.abs(_up.y) < 0.93) this.right.set(-_up.z, 0, _up.x).normalize(); else this.right.set(1, 0, 0).addScaledVector(_up, -_up.x).normalize();
    this.aft.crossVectors(this.right, _up);
  }

  // The field goes after the jets in whole patches, and each keeps what it had.
  #move(x, z) {
    const di = Math.round(x / LEAN_CELL), dj = Math.round(z / LEAN_CELL); if (!di && !dj) return;
    for (const [name, wide] of [['lean', 2], ['speed', 2], ['rest', 2], ['aim', 3]]) {
      const from = this[name], to = new Float32Array(from.length);
      for (let j = Math.max(0, -dj); j < Math.min(WASH_SIDE, WASH_SIDE - dj); j++) {
        const i0 = Math.max(0, -di), i1 = Math.min(WASH_SIDE, WASH_SIDE - di); if (i1 <= i0) continue;
        const o = ((j + dj) * WASH_SIDE + i0 + di) * wide; to.set(from.subarray(o, o + (i1 - i0) * wide), (j * WASH_SIDE + i0) * wide);
      }
      this[name] = to;
    }
    this.centre.addScaledVector(this.right, di * LEAN_CELL).addScaledVector(this.aft, dj * LEAN_CELL);
    // (the ground curves away under it)
    _up.copy(this.centre).normalize(); this.right.addScaledVector(_up, -this.right.dot(_up)).normalize(); this.aft.crossVectors(this.right, _up);
  }

  /** Returns whether the plants have anything new to know. */
  update(dt) {
    const s = this.source, blows = s.on && (s.push > 0.004 || Boolean(s.wind)); s.on = false;
    if (!blows && !this.active) return false;
    let x = 0, z = 0;
    if (blows) {
      if (!this.active) { this.#place(s.at); this.active = true; }
      _v.copy(s.at).sub(this.centre); x = _v.dot(this.right); z = _v.dot(this.aft);
      if (Math.abs(x) > FOLLOW || Math.abs(z) > FOLLOW) { this.#move(x, z); _v.copy(s.at).sub(this.centre); x = _v.dot(this.right); z = _v.dot(this.aft); }
    }
    this.held = Math.min(0.1, this.held + Math.max(0, dt));
    let moves = !this.held;
    while (this.held >= STEP) { this.held -= STEP; moves = this.#step(blows ? s : null, x, z) || moves; }
    if (!blows && !moves) { for (const a of [this.lean, this.speed, this.rest, this.aim]) a.fill(0); this.active = false; }
    const { data, lean, aim } = this;
    for (let k = 0, o = 0; k < CELLS; k++) {
      data[o] = lean[2 * k]; data[o + 1] = lean[2 * k + 1]; data[o + 2] = aim[3 * k + 2];
      o += 4; if ((k + 1) % WASH_SIDE === 0) o += WASH_SIDE * 4;
    }
    this.texture.needsUpdate = true;
    return true;
  }

  // What the wind wants of every patch; half of them each time, which is often enough for gusts.
  #gusts(s, x, z) {
    const { aim } = this, first = this.turn ^= 1;
    for (let k = first; k < CELLS; k += 2) {
      const px = ((k % WASH_SIDE) + 0.5 - HALF) * LEAN_CELL - x, pz = (Math.floor(k / WASH_SIDE) + 0.5 - HALF) * LEAN_CELL - z, r = Math.hypot(px, pz);
      let u;
      if (s.wind) { const c = clamp(r / s.cell - 0.5, 0, s.wind.length - 1.001), i = Math.floor(c); u = mix(s.wind[i], s.wind[i + 1], c - i); }
      else u = JET * s.push * SPREAD / (SPREAD + r) * Math.min(1, (r + 1) / 5);
      if (u < 0.4) { aim[3 * k] = aim[3 * k + 1] = aim[3 * k + 2] = 0; continue; }
      const dx = r > 0.3 ? px / r : 1, dz = r > 0.3 ? pz / r : 0;
      // A gust leaves the middle and runs outward at six tenths of the wind: here is what left that long ago.
      const left = this.run - (SPREAD * r + 0.5 * r * r) / (0.6 * JET * SPREAD);
      const wide = noise(dx * 2.2 + 7, dz * 2.2 + 3, left * 1.7), fine = noise(dx * 5.3 + 31, dz * 5.3 + 11, left * 3.6 + 9), veer = noise(dx * 2.6 + 57, dz * 2.6 + 71, left * 1.3 + 40);
      const gust = u * Math.max(0.12, 1 + 0.62 * wide + 0.42 * fine), over = MOST * (1 - Math.exp(-((gust / BENDS) ** 2)));
      const side = 0.42 * veer + 0.16 * fine, long = 1 / Math.sqrt(1 + side * side);
      aim[3 * k] = over * (dx - dz * side) * long; aim[3 * k + 1] = over * (dz + dx * side) * long;
      aim[3 * k + 2] = 1 - Math.exp(-((gust / 19) ** 2));
    }
  }

  #step(s, x, z) {
    const { lean, speed, rest, aim, quick } = this;
    if (s) { this.run += STEP * Math.max(0.1, s.wind ? Math.max(...s.wind) / 36 : s.push); this.#gusts(s, x, z); }
    let moves = false;
    for (let k = 0; k < CELLS; k++) {
      const w = quick[k];
      if (!s) { aim[3 * k] *= 0.94; aim[3 * k + 1] *= 0.94; aim[3 * k + 2] *= 0.96; }
      const blown = Math.min(1, Math.hypot(aim[3 * k], aim[3 * k + 1]) / MOST), damp = 2 * w * (0.17 + 0.36 * blown);
      for (let a = 0; a < 2; a++) {
        const n = 2 * k + a, want = aim[3 * k + a];
        // Laid flat for a while a stem does not quite get up at once; it takes it a quarter of a minute.
        rest[n] += (0.25 * want - rest[n]) * STEP * (blown > 0.08 ? 0.6 : 0.16);
        speed[n] += ((want + rest[n] * (1 - blown) - lean[n]) * w * w - speed[n] * damp) * STEP;
        lean[n] += speed[n] * STEP;
        if (!moves && (Math.abs(lean[n]) > 4e-3 || Math.abs(speed[n]) > 0.02)) moves = true;
      }
    }
    return moves;
  }
}
