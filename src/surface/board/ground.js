// The piece of a planet a board runs on. As ARGALI's (../../rover/patch.js), with more
// of it kept, for a board is fast; with stones told apart from the snow, for it does not
// climb them; and with the country farther off in coarse, for one who is in the air.
import * as THREE from 'three';
import { GroundPatch } from '../../rover/patch.js';

const { clamp, lerp } = THREE.MathUtils;
const WIDE = 4, SIDE = 128, MASK = SIDE - 1;      // the coarse net: metres, crossings
const RELAY = 160;                                 // metres from its middle before the frame is laid anew
const SOFT = .05, SINKS = .010;                    // of what a boot sinks by, a board does, and the most: it lies on the snow
const SKIMS = .05, WADES = .40;                     // metres of water a board goes over, no deeper than the first; from the second on it goes under
const LOW = .20;                                   // a stone no higher over the snow is ridden over

export class SnowGround extends GroundPatch {
  constructor(options) {
    super({ ...options, side: 256 });
    this.farKeys = new Int32Array(SIDE * SIDE * 2).fill(0x7fffffff);
    this.farHigh = new Float32Array(SIDE * SIDE);
    this.boulders = [];
  }

  lay(planet, at, ahead) { super.lay(planet, at, ahead); this.farKeys.fill(0x7fffffff); this.boulders.length = 0; }
  /** How far it may go; the bend of a small world is less patient. */
  get relay() { return Math.min(RELAY, .004 * this.planet.R); }
  wades(deep) { return Math.min(deep, SKIMS + 3 * Math.max(0, deep - WADES)); }
  sinks(whole) { return Math.min(SINKS, whole * SOFT); }

  #far(ix, iz) {
    const k = (iz & MASK) * SIDE + (ix & MASK), { farKeys } = this;
    if (farKeys[2 * k] !== ix || farKeys[2 * k + 1] !== iz) { farKeys[2 * k] = ix; farKeys[2 * k + 1] = iz; this.farHigh[k] = this.land(ix * WIDE, iz * WIDE); }
    return this.farHigh[k];
  }

  /** The country some way off: how high it lies, to a hand's breadth. */
  ahead(x, z) {
    const u = x / WIDE, v = z / WIDE, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
    return lerp(lerp(this.#far(i, j), this.#far(i + 1, j), a), lerp(this.#far(i, j + 1), this.#far(i + 1, j + 1), a), b) + this.lift - this.soft;
  }

  gather(x, y, z, ship, dt) {
    super.gather(x, y, z, ship, dt);
    [this.boulders, this.stones] = [this.stones, this.boulders]; this.stones.length = 0;
  }

  /** How far a stone stands out of the snow there. */
  stoneAt(x, z) {
    let best = 0; if (!this.boulders.length) return 0;
    const snow = this.height(x, z);
    for (const s of this.boulders) { const top = this.stone(s, x, z, snow); if (top > best && top < 9) best = top; }
    return best;
  }

  /**
   * What stands in the way of a board at (x, z) that goes along (dx, dz), high metres over the snow:
   * { x, z: which way it is from the board; kind; trunk }, or null.
   */
  meets(x, z, dx, dz, high = 0) {
    for (const trunk of this.trunks) {
      if (trunk.gone) continue;
      const u = trunk.x - x, v = trunk.z - z, r = trunk.r + .30, on = clamp(u * dx + v * dz, -.6, .6), ex = u - on * dx, ez = v - on * dz, d = Math.hypot(ex, ez);
      if (d < r && high < 6) return { x: ex / Math.max(d, 1e-4), z: ez / Math.max(d, 1e-4), deep: r - d, kind: 'tree', trunk };
    }
    for (const reach of [.8, .3]) if (this.stoneAt(x + dx * reach, z + dz * reach) > LOW + high) return { x: dx, z: dz, deep: 0, kind: 'rock' };
    return null;
  }
}
