// The stones beyond the walker's own, out to where the largest is a pixel
// tall, worked out in the worker a square of cells at a time.
//
// They are not other stones: each ring (rock-reach.js) asks the same cells the
// walker's tiers do for the stones of one size, and sends them on as the bare
// instances they are drawn as (rock-distance.js). So a stone that is a speck
// from the air is the one that is walked up to, on every kind of world.
import { Matrix4, Vector3 } from '../vendor/three.core.js';
import { direction } from './vegetation/cell-grid.js';
import { buildRockCell } from './rock-placement.js';
import { packTint } from './rock-lanes.js';
import { paintCell } from './rock-paint.js';
import { HAND, LOST } from './rock-reach.js';
import { SHORE_RINGS, ShoreSower } from './vegetation/shore-country.js';

const SIDE = 2 ** 20, RINGS = 16, FULL = 2400;
const BRIEF = 0.8;       // what is in view for fewer seconds than this at the speed of the eye is not begun
const _m = new Matrix4(), _p = new Vector3(), _s = new Vector3(), _d = new Vector3(), _way = new Vector3(), _middle = new Vector3(), _to = new Vector3();

/** Every square of `chunk` by `chunk` cells within `radius` metres of a place, with how far away it is. */
export function squaresAbout(up, R, n, chunk, radius, visit) {
  const quarter = Math.PI / 4, reach = radius / R, last = Math.ceil(n / chunk) - 1;
  for (let face = 0; face < 6; face++) {
    const axis = face >> 1, major = up.getComponent(axis) * (face & 1 ? -1 : 1);
    if (major < 1 / Math.sqrt(3) - reach || major <= 0) continue;
    const uv = (k) => (Math.atan(up.getComponent((axis + k) % 3) / major) / quarter + 1) * n / 2;
    const cx = uv(1), cy = uv(2), span = Math.ceil(reach * n / (2 * quarter * Math.max(0.15, major - reach))) + 2;
    const x0 = Math.max(0, Math.floor((cx - span) / chunk)), x1 = Math.min(last, Math.floor((cx + span) / chunk));
    const y0 = Math.max(0, Math.floor((cy - span) / chunk)), y1 = Math.min(last, Math.floor((cy + span) / chunk));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      direction(face, Math.min(n, (x + 0.5) * chunk), Math.min(n, (y + 0.5) * chunk), n, _d);
      const away = _d.distanceTo(up) * R;
      if (away <= radius) visit(face, x, y, away);
    }
  }
}

export class RockHorizon {
  /**
   * `split`: the largest reach of the walker's first tier; `lost`: how many
   * times its sight a stone is drawn; `shore`: whether to dress the beaches,
   * with things numbered on from the last of the `assets`.
   */
  constructor(planet, { roles, rings, assets, split, lost = LOST, shore = false }, scanOf) {
    this.planet = planet;
    this.roles = roles;
    this.split = split;
    this.lost = lost;
    this.scanOf = scanOf;
    this.shore = shore ? new ShoreSower(planet, assets.length, scanOf) : null;
    this.rings = [...rings, ...(shore ? SHORE_RINGS : [])].map((ring) => ({ ...ring, nth: SHORE_RINGS.indexOf(ring), n: Math.ceil(planet.R * Math.PI / (2 * ring.cell)), radius: ring.radius * lost / LOST }));
    this.kinds = new Map(assets.map((id, i) => [id, i]));
    this.up = new Vector3();
    this.sent = new Map();      // the squares the scene has, and the paint they were sent in
    this.queue = [];
    this.passed = [];           // squares it would be too late for
    this.dropped = [];
    this.told = true;           // the scene knows how things stand
    this.paint = 0;
  }

  get waiting() { return this.queue.length > 0 || this.dropped.length > 0 || !this.told; }

  /**
   * The eye has come to stand over `up`, `alt` metres above the ground, and
   * will have moved by `run` metres a moment from now, at `speed`: what is to
   * come into view on the way has to be there by then. `at` is where the scene
   * has the eye, and comes back with what is told of it.
   */
  look(eye) {
    const { up, alt = 0, run = [0, 0, 0], speed = 0 } = this.eye = eye, { R } = this.planet, keep = new Set();
    this.up.fromArray(up).normalize();
    const length = _way.fromArray(run).length();
    if (length > 0) _way.divideScalar(length);
    _middle.copy(this.up).addScaledVector(_way, length / 2 / R).normalize();
    this.queue.length = 0;
    this.passed = [];
    this.told = false;
    this.rings.forEach((ring, index) => {
      if (alt >= ring.radius) return;
      const half = ring.chunk * ring.cell * 0.75, ground = Math.sqrt(ring.radius ** 2 - alt ** 2) + half, brief = 2 * ground < BRIEF * speed;
      squaresAbout(_middle, R, ring.n, ring.chunk, ground + 2 * half + length / 2, (face, x, y) => {
        const away = _to.copy(_d).sub(this.up).multiplyScalar(R).length(), along = _to.dot(_way), aside = Math.sqrt(Math.max(0, away ** 2 - along ** 2));
        const off = Math.hypot(aside, along - Math.min(length, Math.max(0, along)));
        if (off > ground + 2 * half) return;
        const key = ((face * SIDE + y) * SIDE + x) * RINGS + index;
        keep.add(key);
        if (off > ground || this.sent.get(key) === this.paint) return;
        // The largest on the screen first, and then what comes into view the soonest;
        // but the stones near by the walker's own tiers are bringing.
        const near = Math.hypot(Math.max(0, away - half), alt), share = near / ring.radius;
        const rank = away > ground ? 1 + (along - Math.sqrt(Math.max(0, ground ** 2 - aside ** 2))) / length : share < HAND / LOST && !ring.shore ? share + 1 : share;
        (brief ? this.passed : this.queue).push({ ring, face, x, y, key, rank, near });
      });
    });
    this.queue.sort((a, b) => b.rank - a.rank);
    for (const key of this.sent.keys()) if (!keep.has(key)) { this.sent.delete(key); this.dropped.push(key); }
  }

  // How near to the eye the first gap is in each lattice of what grows by the sea
  gaps() {
    if (!this.shore) return null;
    const near = SHORE_RINGS.map(({ shore }) => shore === 'grass' ? 1e9 : 0);
    for (const list of [this.queue, this.passed]) for (const { ring, near: away } of list) if (ring.shore === 'grass' && away < near[ring.nth]) near[ring.nth] = away;
    return near;
  }

  /** The ground has other colours now: send everything once more. */
  repaint() { this.paint++; if (this.eye) this.look(this.eye); }

  /** Up to `ms` milliseconds of stones, or null when there is nothing to tell. */
  work(ms) {
    if (!this.waiting) return null;
    const until = performance.now() + ms, origin = _p.copy(this.up).multiplyScalar(this.planet.R).toArray();
    const out = { keys: [], counts: [], kinds: [], lanes: [], tints: [] };
    while (this.queue.length && out.kinds.length < FULL) {
      const square = this.queue.pop(), before = out.kinds.length;
      this.build(square, origin, out);
      this.sent.set(square.key, this.paint);
      out.keys.push(square.key);
      out.counts.push(out.kinds.length - before);
      if (performance.now() >= until) break;
    }
    this.told = true;
    return { at: this.eye.at, near: this.gaps(), origin, keys: Float64Array.from(out.keys), counts: Uint32Array.from(out.counts), kinds: Uint8Array.from(out.kinds),
      lanes: Float32Array.from(out.lanes), tints: Float32Array.from(out.tints), dropped: Float64Array.from(this.dropped.splice(0)), left: this.queue.length };
  }

  build({ ring, face, x, y }, origin, out) {
    const { planet, roles } = this, { n, chunk } = ring;
    for (let j = y * chunk; j < Math.min(n, (y + 1) * chunk); j++) for (let i = x * chunk; i < Math.min(n, (x + 1) * chunk); i++) {
      if (ring.shore) { this.shore.build(ring, { face, x: i, y: j, n }, origin, out); continue; }
      const rocks = buildRockCell(planet, roles, ring, { face, x: i, y: j, n });
      if (!rocks.length) continue;
      paintCell(planet, rocks, this.scanOf);
      for (const rock of rocks) this.pack(rock, ring, origin, out);
    }
  }

  pack(rock, ring, [x, y, z], out) {
    const { asset, root, quaternion, scale, tall, reach, sight, soil, cover, bed, tint, shade } = rock, at = out.tints.length;
    _m.compose(_p.set(root.x - x, root.y - y, root.z - z), quaternion, _s.set(scale, tall, scale));
    _m.elements[3] = -sight;
    _m.elements[7] = soil;
    _m.elements[11] = cover;
    _m.elements[15] = bed;
    for (let i = 0; i < 16; i++) out.lanes.push(_m.elements[i]);
    packTint(tint.r * shade, tint.g * shade, tint.b * shade, ring.kin === 0 && reach > this.split && !asset.flat ? 3 : ring.kin, out.tints, at);
    out.kinds.push(this.kinds.get(asset.id));
  }
}
