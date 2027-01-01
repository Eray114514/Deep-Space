// The country of one race, laid out flat once and for all: metres, y up, the hill falling to
// -Z from the start. Everybody in it is told where they are by this, whichever piece of
// ground they ride on just now; the ones made of light have it for their ground.
// No pictures here, and nothing that a thread could not load.
import { Matrix4, Quaternion, Vector3 } from '../../../vendor/three.core.js';
import { rampAt } from './ramps.js';

const CELL = .5, SIDE = 512, MASK = SIDE - 1;       // metres, crossings kept
const _d = new Vector3(), _v = new Vector3(), _m = new Matrix4(), _q = new Quaternion();

export class Chart {
  /** field: the planet; dir: planet-local, of the start; way: planet-local, the way it goes from there. */
  constructor(field, dir, way) {
    this.field = field; const up = this.up = new Vector3().copy(dir).normalize();
    this.back = new Vector3().copy(way).addScaledVector(up, -up.dot(way)).normalize().negate(); this.right = new Vector3().crossVectors(up, this.back);
    this.turn = new Quaternion().setFromRotationMatrix(_m.makeBasis(this.right, up, this.back));
    this.base = field.R + field.height(up, field.fullMaxFreq); this.ramps = [];
    this.keys = new Int32Array(SIDE * SIDE * 2).fill(0x7fffffff); this.high = new Float64Array(SIDE * SIDE);
  }

  /** The direction that lies at (x, z). */
  toDir(x, z, out = new Vector3()) { return out.copy(this.up).multiplyScalar(this.base).addScaledVector(this.right, x).addScaledVector(this.back, z).normalize(); }
  toLocal(p, out = new Vector3()) { const { x, y, z } = p; return this.toDir(x, z, out).multiplyScalar(this.base + y); }
  fromLocal(local, out = new Vector3()) { _v.copy(local); const far = _v.length(), k = this.base / _v.dot(this.up); return out.set(_v.dot(this.right) * k, far - this.base, _v.dot(this.back) * k); }
  /** How what stands upright at (x, z) is turned, in the planet's axes. */
  turnAt(x, z, out = new Quaternion()) { return out.setFromUnitVectors(this.up, this.toDir(x, z, _d)).multiply(this.turn); }
  /** A planet-local direction, as it is told there. */
  wayAt(way, x, z, out = new Vector3()) { return out.copy(way).applyQuaternion(this.turnAt(x, z, _q).invert()); }

  bare(x, z) { const { field } = this; return field.R + field.height(this.toDir(x, z, _d), field.fullMaxFreq) - this.base; }
  #node(i, j) {
    const k = (j & MASK) * SIDE + (i & MASK), { keys } = this;
    if (keys[2 * k] !== i || keys[2 * k + 1] !== j) { keys[2 * k] = i; keys[2 * k + 1] = j; this.high[k] = this.bare(i * CELL, j * CELL); }
    return this.high[k];
  }
  /** The snow at (x, z). */
  snow(x, z) {
    const u = x / CELL, v = z / CELL, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, n = this.#node(i, j), m = this.#node(i, j + 1);
    return (n + (this.#node(i + 1, j) - n) * a) * (1 - b) + (m + (this.#node(i + 1, j + 1) - m) * a) * b;
  }
  /** And with what is set up on it, for one who has come onto `on` from the front. */
  height(x, z, on = null) { return this.snow(x, z) + (on ? rampAt(on, x, z) : 0); }
}
