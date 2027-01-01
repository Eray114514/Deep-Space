// The piece of a planet IBEX runs on: ARGALI's (../../rover/patch.js), kept fine about the
// wheels and in metres farther off, for it is fast and flies; and what of it there is to say
// to a tyre: how it holds, how deep one goes in, how loose it is, and what flies up.
import * as THREE from 'three';
import { GroundPatch } from '../../rover/patch.js';
import { raisedAt } from '../../rover/raised.js';
import { frozenOver, snowSink } from '../../snow-depth.js';

const { clamp, lerp, smoothstep } = THREE.MathUtils, { abs, hypot, max, min, sqrt } = Math;
const SIDE = 256, MASK = SIDE - 1;                 // of the net in metres
const FINE = [9, 14];                              // metres from the wheels: so far each stone is told, and from there none
const RELAY = 110;                                 // metres from its middle before the frame is laid anew
const DRAWS = .34;                                 // metres of water it stands in; on deeper water it is borne, by its tyres and its jets
const SINKS = -.5;                                 // metres the whole of it may be let down to land that is drawn lower
const FIRN = .036;                                 // a boot goes no deeper than this into ice with a little snow frozen to it
const WALL = .80;                                  // metres a stone stands up at once: no wheel goes over that
// Of what lies there, for the tyres: the hold of a dry trail that is left, how far they go in, how loose it is
const LIES = { sand: [.70, .34, .42], soil: [1, 0, .16], grass: [.94, .03, .14], wood: [.90, .04, .24], rock: [1, 0, .34], regolith: [.80, .16, .40], snow: [.52, .55, .30], ice: [.17, 0, .04], water: [.60, .5, .2] };

const _d = new THREE.Vector3(), _p = new THREE.Vector3();

export class TrailGround extends GroundPatch {
  constructor(options) {
    super({ ...options, side: 256 });
    this.midKeys = new Int32Array(SIDE * SIDE * 2).fill(0x7fffffff); this.midHigh = new Float32Array(SIDE * SIDE);
    this.x = this.z = 0;                           // where the wheels are
    this.lies = { kind: 'soil', soil: new THREE.Color(.40, .295, .205), white: null, cover: 0 }; this.asks = new THREE.Vector3(1e9, 0, 0);
    this.surface = { kind: 'soil', hold: 1, sunk: 0, rough: .16, wet: 0 };
  }

  lay(planet, at, ahead) { super.lay(planet, at, ahead); this.midKeys.fill(0x7fffffff); this.x = this.z = 0; this.asks.set(1e9, 0, 0); }
  /** How far it may go; the bend of a small world is less patient. */
  get relay() { return min(RELAY, .004 * this.planet.R); }
  wades(deep) { return min(deep, DRAWS); }
  /** Of a river `land` tells the bed already, and that it is borne; the sea is for this to say. */
  land(x, z) {
    const y = super.land(x, z), { planet } = this; if (!planet.hasLiquid || planet.liquid === 'lava' || this.wet) return y;
    const r = planet.R + planet.seaLevel - DRAWS; return max(y, sqrt(max(0, r * r - x * x - z * z)) - this.base);
  }
  /** Metres of water at a planet-local direction. */
  deep(dir) {
    const { planet } = this; if (!planet.hasLiquid || planet.liquid === 'lava') return 0;
    const g = planet.landform && planet.groundAt ? planet.groundAt(dir, planet.fullMaxFreq) : null; if (g && g.rel < 0 && g.h > planet.seaLevel) return frozenOver(planet, dir, g.h) ? 0 : -g.rel;
    return max(0, planet.seaLevel - planet.height(dir, planet.fullMaxFreq));
  }
  sinks(whole) { return whole * .48; }

  #mid(ix, iz) {
    const k = (iz & MASK) * SIDE + (ix & MASK), { midKeys } = this;
    if (midKeys[2 * k] !== ix || midKeys[2 * k + 1] !== iz) { midKeys[2 * k] = ix; midKeys[2 * k + 1] = iz; this.midHigh[k] = this.land(ix, iz); }
    return this.midHigh[k];
  }
  /** The country some way off, stones left out; nearer than that it is the ground itself. */
  ahead(x, z) {
    const far = hypot(x - this.x, z - this.z), near = 1 - smoothstep(far, ...FINE); if (near > .999) return this.height(x, z);
    const i = Math.floor(x), j = Math.floor(z), a = x - i, b = z - j, y = lerp(lerp(this.#mid(i, j), this.#mid(i + 1, j), a), lerp(this.#mid(i, j + 1), this.#mid(i + 1, j + 1), a), b) + this.lift - this.soft;
    return near > .001 ? lerp(y, this.height(x, z), near) : y;
  }

  gather(x, y, z, ship, dt) {
    this.x = x; this.z = z; super.gather(x, y, z, ship, dt); if (!this.planet) return;
    // (land told from wide triangles may lie metres under what is there a moment later: rather a little over it than buried, and the camera with them)
    if (this.lift < SINKS) { this.lift = SINKS; this.lifting = 0; }
    const { surface: s, lies, planet } = this;
    if (hypot(this.asks.x - x, this.asks.z - z) > .8) {
      this.asks.set(x, 0, z); const at = this.toLocal(_p.set(x, y, z), _p); raisedAt(planet, at, lies); let kind = lies.cover > .5 || this.kind === 'snow' ? 'snow' : lies.kind;
      // snow that is frozen through, on a river that is shut or on a world of ice, is ice to a tyre; the wind has left more on it in some places than in others
      if (kind === 'snow' || planet.bare?.spec?.form === 'ice') {
        const dir = _d.copy(at).normalize(), sink = snowSink(planet, dir, planet.height(dir, planet.fullMaxFreq)), firn = sink > 0 && sink < FIRN, k = planet.R / 34;
        if (firn && (planet.bare || planet.groundAt?.(dir, planet.fullMaxFreq).rel < 0)) { this.bareIce = planet.nD ? 1 - smoothstep(planet.nD.noise(dir.x * k, dir.y * k, dir.z * k), -.25, .15) : 1; kind = 'ice'; } else this.packed = 1 - smoothstep(sink, .02, .12);
      }
      const [hold, sunk, loose] = LIES[kind] ?? LIES.soil; this.to = { kind, hold: kind === 'ice' ? lerp(.46, hold, this.bareIce) : kind === 'snow' ? lerp(hold, .70, this.packed) : hold, sunk: kind === 'snow' ? lerp(sunk, .10, this.packed) : kind === 'ice' ? .05 * (1 - this.bareIce) : sunk, rough: loose };
      if (typeof this.under === 'number' && this.under > .5) { this.to.hold = min(this.to.hold, .82); this.to.sunk = max(this.to.sunk, .10); }
      s.kind = kind; if (!s.known) { Object.assign(s, this.to); s.known = true; }
    }
    // (in water it is the water that is felt)
    const wet = s.wet = clamp((this.water(x, z) - this.height(x, z)) / DRAWS, 0, 1), k = dt > 0 ? 1 - Math.exp(-9 * dt) : 1, to = this.to;
    s.hold += (lerp(to.hold, .42, wet) - s.hold) * k; s.sunk += (max(to.sunk, 1.25 * wet) - s.sunk) * k; s.rough += (lerp(to.rough, .10, wet) - s.rough) * k;
  }

  /** The bare land and what lies on it, but no wheel climbs a wall of stone. */
  wall(x, z, dx, dz) { const a = this.height(x + dx * .55, z + dz * .55), b = this.height(x + dx * .95, z + dz * .95), y = this.height(x, z); return this.stones.length > 0 && b - y > WALL && b - a > .45 && b - y - (this.bare(x + dx * .95, z + dz * .95) - this.bare(x, z)) > WALL * .8; }

  /**
   * What stands in the way at (x, z) of who goes along (dx, dz), `high` metres over the ground:
   * { x, z: which way it is from them; deep; kind; trunk; aside: 0 square on .. 1 only brushed }, or null.
   */
  meets(x, z, dx, dz, high = 0) {
    for (const trunk of this.trunks) {
      if (trunk.gone) continue;
      const u = trunk.x - x, v = trunk.z - z, r = trunk.r + .34, on = clamp(u * dx + v * dz, -.7, .8), ex = u - on * dx, ez = v - on * dz, d = hypot(ex, ez);
      if (d < r && high < 6) return { x: ex / max(d, 1e-4), z: ez / max(d, 1e-4), deep: r - d, kind: 'tree', trunk, aside: abs(ex * dx + ez * dz) > .3 * d ? 0 : clamp((d - trunk.r) / .34, 0, 1) };
    }
    if (high < .5 && this.wall(x, z, dx, dz)) return { x: dx, z: dz, deep: 0, kind: 'rock', aside: 0 };
    return null;
  }
}
