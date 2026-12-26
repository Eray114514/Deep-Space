// Where a hillside is too steep to hold its soil it is a wall of bedrock. This
// lays one cell of that wall: pieces of scanned rock face over one another,
// each turned to the slope with its back in the hill.
//
// They are found along contours. Rock breaks along its beds, so neighbours in
// a row belong together; and a contour is where a wall is to be found at all:
// a sheer face has no width on a map, yet every contour between its foot and
// its head runs along it.
//
// Nothing but the height of the ground is read, so this runs in the worker
// (src/rock-worker.js) and knows nothing of how the terrain was made.
import { Vector3 } from '../vendor/three.core.js';
import { direction, mixBits } from './vegetation/cell-grid.js';
import { packCover, packGround } from './rock-lanes.js';
import { behindFall, fallNear, sprayAt } from './landform/fall-stones.js';

// Three sizes of piece, in metres across. The largest are the wall as it is
// seen from kilometres off; the others clad what is too small or too bent for
// a large one. A piece is out of sight (src/cliff-field.js) before its tier ends.
export const WALL_TIERS = [
  { least: 58, most: 120, cell: 512, radius: 4400, salt: 0x3c6ef372 },
  { least: 30, most: 60, cell: 256, radius: 2200, salt: 0x1f83d9ab },
  { least: 15, most: 31, cell: 128, radius: 1100, salt: 0x5be0cd19 },
];
// The gorge of a waterfall is a dozen metres from its brink to its foot as the map
// has it, which the cells of those miss half of. It is looked at more closely, cell by
// cell of the smallest, for smaller pieces between the others.
export const GORGE_TIER = { least: 9, most: 19, cell: 64, salt: 0x6a09e667, turn: 0.8, rows: 0.2 };
const STEPS = 9;         // contours are looked for along this many steps of a cell's side
const GENTLE = 0.80;     // rise over run where the first rock shows, 39 degrees
const SHEER = 1.18;      // and where nothing else does, 50
const STRETCH = 4.6;     // the most a scan is enlarged
const SHRINK = 0.7;      // and reduced: a whole mountainside made small is a knob
const RELIEF = 0.13;     // how far its face stands out, of its length: a wall is a plane with cracks in it, not a heap
// One piece in a cell's list: which scan, its middle, its three axes at their
// full lengths, two lanes of src/rock-lanes.js, half its diagonal, a number of
// its own, the height of the ground there, how steep it is, and how far out of
// it the piece was set.
export const PIECE = { scan: 0, at: 1, axes: 4, cover: 13, bed: 14, reach: 15, own: 16, height: 17, slope: 18, proud: 19, stride: 20 };

const ENDS = [[0, 1], [0, -1], [1, 0], [-1, 0], [0.9, 0.9], [-0.9, 0.9]];
const _up = new Vector3(), _v = new Vector3(), _w = new Vector3();
const _fall = new Vector3(), _level = new Vector3(), _out = new Vector3(), _rise = new Vector3(), _along = new Vector3(), _normal = new Vector3();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const unit = (seed, k) => (mixBits((seed + Math.imul(k, 0x9e3779b9)) >>> 0) >>> 8) / 16777216;
// Smooth noise with a feature to the unit, from 0 to 1.
const corner = (x, y, z, seed) => (mixBits((Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(z, 0xc2b2ae3d) ^ seed) >>> 0) >>> 8) / 16777216;
function drift(x, y, z, seed) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, y - j), w = smooth(0, 1, z - k);
  let sum = 0;
  for (let c = 0; c < 8; c++) sum += (c & 1 ? u : 1 - u) * (c & 2 ? v : 1 - v) * (c & 4 ? w : 1 - w) * corner(i + (c & 1), j + (c >> 1 & 1), k + (c >> 2), seed);
  return sum;
}
const seedOf = (p, face, x, y, salt) => mixBits((Math.imul(face + 1, 0x9e3779b1) ^ Math.imul(x, 0x85ebca77) ^ Math.imul(y, 0xc2b2ae3d) ^ p.intSeed ^ salt) >>> 0);

// The ground in and about a cell, measured where it is asked for on a lattice
// twice as fine as the steps, and drawn straight in between. A wall asks
// twenty times for every piece, and one height costs as much as all the rest.
const FINE = 2 * STEPS, MARGIN = 3, SIDE = FINE + 2 * MARGIN + 1;
const nodes = new Float64Array(SIDE * SIDE);
class Lattice {
  constructor(p, cell) {
    this.p = p;
    this.cell = cell;
    nodes.fill(NaN);
    // metres east and north for each lattice step, at the middle of the cell
    const middle = direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _up);
    this.x = direction(cell.face, cell.x + 0.5 + 1 / FINE, cell.y + 0.5, cell.n, new Vector3()).sub(middle).multiplyScalar(p.R);
    this.y = direction(cell.face, cell.x + 0.5, cell.y + 0.5 + 1 / FINE, cell.n, new Vector3()).sub(middle).multiplyScalar(p.R);
  }

  node(i, j) {
    const k = (Math.min(FINE + MARGIN, Math.max(-MARGIN, j)) + MARGIN) * SIDE + Math.min(FINE + MARGIN, Math.max(-MARGIN, i)) + MARGIN;
    if (Number.isNaN(nodes[k])) {
      const { cell } = this;
      nodes[k] = this.p.height(direction(cell.face, cell.x + i / FINE, cell.y + j / FINE, cell.n, _w), this.p.fullMaxFreq);
    }
    return nodes[k];
  }

  at(x, y) {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    return (this.node(i, j) * (1 - u) + this.node(i + 1, j) * u) * (1 - v) + (this.node(i, j + 1) * (1 - u) + this.node(i + 1, j + 1) * u) * v;
  }

  // Stand at a place of the lattice, facing up the hillside as it lies for
  // `reach` metres about. Sets `_up`, `_fall` and `_level`.
  stand(i, j, reach) {
    const { cell } = this;
    this.i = i;
    this.j = j;
    this.h = this.at(i, j);
    direction(cell.face, cell.x + i / FINE, cell.y + j / FINE, cell.n, _up);
    _fall.set(-_up.y, _up.x, 0);
    if (_fall.lengthSq() < 1e-6) _fall.set(1, 0, 0);
    _fall.addScaledVector(_up, -_fall.dot(_up)).normalize();
    this.face();
    const east = this.off(reach, 0) - this.off(-reach, 0), north = this.off(0, -reach) - this.off(0, reach);
    this.slope = Math.hypot(east, north) / (2 * reach);
    if (this.slope > 0) {
      _fall.multiplyScalar(east).addScaledVector(_level, -north).normalize();
      this.face();
    }
  }

  // Lattice steps for a metre up the hillside, and for one along the contour.
  face() {
    const { x, y } = this;
    _level.crossVectors(_fall, _up);
    const a = x.dot(_fall), b = y.dot(_fall), c = x.dot(_level), d = y.dot(_level), f = 1 / (a * d - b * c);
    this.a = d * f; this.b = -b * f; this.c = -c * f; this.d = a * f;
  }

  // The place some metres up the hillside and along it, and the height there.
  place(fall, level) { return [this.i + this.a * fall + this.b * level, this.j + this.c * fall + this.d * level]; }

  off(fall, level) { return this.at(this.i + this.a * fall + this.b * level, this.j + this.c * fall + this.d * level); }

  // The rise over a run up the hillside, the same distance either way.
  rise(run) { return (this.off(run, 0) - this.off(-run, 0)) / (2 * run); }
}

/** `walls` are the scans to lay: `about.size` is width, height and how far the face stands out. */
export function buildWallCell(p, walls, tier, cell) {
  const pieces = [];
  if (!walls.length) return pieces;
  if (tier.salt === WALL_TIERS[2].salt && p.landform?.flow && fallNear(p, direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _up), 170))
    for (let k = 0; k < 4; k++) pieces.push(...buildWallCell(p, walls, GORGE_TIER, { face: cell.face, n: 2 * cell.n, x: 2 * cell.x + (k & 1), y: 2 * cell.y + (k >> 1) }));
  // A solved landform (landform/) breaks its slopes into ribs and beds of its own: everywhere
  // else on it a slab looks stuck on, for its outline is square
  if (p.landform && tier !== GORGE_TIER) return pieces;
  const ground = new Lattice(p, cell), step = tier.cell / STEPS;
  // A wall that takes a piece this size shows between samples three steps
  // apart. Most ground is dismissed here.
  let most = 0;
  for (let j = 0; j <= FINE; j += 6) for (let i = 0; i <= FINE; i += 6) {
    if (i) most = Math.max(most, Math.abs(ground.node(i, j) - ground.node(i - 6, j)));
    if (j) most = Math.max(most, Math.abs(ground.node(i, j) - ground.node(i, j - 6)));
  }
  if (most < 0.22 * 3 * step) return pieces;

  const seed = seedOf(p, cell.face, cell.x, cell.y, tier.salt);
  // one kind of rock has the upper hand over a mile or so of country
  const wide = Math.max(1, Math.round(1536 / tier.cell));
  const country = seedOf(p, cell.face, Math.floor(cell.x / wide), Math.floor(cell.y / wide), 0x2545f491);
  const living = p.type === 'lush' || p.type === 'ocean';
  const damp = living ? smooth(0, 0.45, p.landMoisture(direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _up))) : 0;
  const band = (tier.rows ?? 0.3) * Math.sqrt(tier.least * tier.most);

  for (let edge = 0; edge < 2 * STEPS * STEPS; edge++) {
    const down = edge % 2, i = 2 * ((edge >> 1) % STEPS), j = 2 * Math.floor((edge >> 1) / STEPS);
    const a = ground.node(i, j), b = down ? ground.node(i, j + 2) : ground.node(i + 2, j);
    if (Math.abs(b - a) < 0.5 * step) continue;
    const between = down ? ground.node(i, j + 1) : ground.node(i + 1, j), lo = Math.min(a, b), hi = Math.max(a, b);
    for (let row = Math.floor(lo / band); row <= Math.ceil(hi / band); row++) {
      const own = mixBits((seed ^ Math.imul(edge + 1, 0x27d4eb2f) ^ Math.imul(row + 4096, 0x165667b1)) >>> 0);
      const level = (row + 0.6 * (unit(own, 0) - 0.5)) * band;
      if (level < lo || level >= hi) continue;
      // where the ground passes that height
      const first = (level < between) !== (level < a), from = first ? a : between, to = first ? between : b;
      const t = (first ? 0 : 1) + (level - from) / (to - from);
      const x = i + (down ? 0 : t), y = j + (down ? t : 0);
      const piece = lay(p, walls, tier, own, country, ground, x, y, level);
      if (!piece) continue;
      const h = piece[PIECE.height], snow = living ? p.snowWeightAt(_up, h) : 0;
      if (p.hasLiquid && h < p.seaLevel - 3) continue;
      // (moss in the spray of a fall, whatever the country is like)
      const spray = living && p.landform?.flow ? sprayAt(p, _up) : 0;
      piece[PIECE.cover] = packCover(snow, Math.max(damp, spray) * (0.3 + 0.6 * unit(own, 21)) * (1 - snow), (living ? 0.62 : 0.4) * (1 - snow));
      pieces.push(...piece);
    }
  }
  return pieces;
}

// One piece against the ground near x, y on the lattice, `level` high. Leaves
// where it went in `_up`.
function lay(p, walls, tier, own, country, ground, x, y, level) {
  const size = tier.least * (tier.most / tier.least) ** unit(own, 1), reach = Math.max(0.16 * size, tier.cell / FINE);
  ground.stand(x, y, reach);
  if (ground.slope < GENTLE * 0.8) return null;
  // The lattice would stand them in columns: move along the contour, and back onto it.
  const aside = (unit(own, 15) - 0.5) * 1.4 * tier.cell / STEPS;
  ground.stand(...ground.place(Math.min(reach, Math.max(-reach, (level - ground.off(0, aside)) / ground.slope)), aside), reach);
  if (ground.slope < GENTLE * 0.8) return null;
  // Where a larger piece finds a place this one would only roughen it.
  if (tier !== WALL_TIERS[0] && tier !== GORGE_TIER && unit(own, 8) < 0.93) {
    const larger = 1.38 * tier.most, rise = ground.rise(0.3 * larger / Math.hypot(1, ground.slope));
    if (unit(own, 8) < 0.93 * smooth(GENTLE, SHEER, rise) && settle(ground, Math.atan(rise), 0.3 * larger, 0.34 * larger, 0.8 * RELIEF * larger) < Infinity) return null;
  }
  // Short of sheer, rock shows in ribs and tracts. The gullies between carry
  // its rubble, and hold the snow.
  const across = 0.4 * size, hollow = Math.min(1, Math.max(-1, (ground.off(0, across) + ground.off(0, -across) - 2 * ground.h) / (2 * across)));
  const tract = smooth(0.24, 0.76, 0.68 * drift(_up.x * p.R / 330, _up.y * p.R / 330, _up.z * p.R / 330, p.intSeed)
    + 0.32 * drift(_up.x * p.R / 118, _up.y * p.R / 118, _up.z * p.R / 118, ~p.intSeed));
  const need = Math.max(GENTLE, GENTLE + (SHEER - GENTLE) * (0.72 * tract + 0.28 * unit(own, 7)) + 0.4 * hollow);
  for (const part of [1, 0.62]) {
    const piece = fit(p, walls, tier, own, country, ground, part * size, need);
    if (piece) return piece;
  }
  return null;
}

// How far a plate at this angle, `high` and `side` from its middle to its
// ends, has to go back into the hill until the ground closes over them. On a
// brow no way is far enough, or so far that nothing of it would show.
function settle(ground, angle, high, side, most) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  let back = 0;
  for (const [u, v] of ENDS) {
    const bare = (d) => ground.h + v * high * sin - d * cos - ground.off(v * high * cos + d * sin, u * side);
    const now = bare(0);
    if (now <= 0.05 * most) continue;
    const then = bare(most);
    if (then > 0) return Infinity;
    back = Math.max(back, most * now / (now - then));
  }
  return back;
}

// A piece of about this size where the lattice stands, or nothing if the
// hillside is not that steep or bends away from it.
function fit(p, walls, tier, own, country, ground, size, need) {
  let scan = Math.floor((unit(own, 2) < 0.4 ? unit(country, 1) : unit(own, 3)) * walls.length);
  for (let k = 0; k < walls.length && (size > walls[scan].longest * STRETCH || size < walls[scan].longest * SHRINK); k++) scan = (scan + 1) % walls.length;
  const wall = walls[scan], [width, height, depth] = wall.about.size;
  const scale = Math.min(STRETCH, size / wall.longest);
  // Joints run up and down a face, beds along it, and so the scan is drawn out.
  // Jointed rock can also lie on its side, or stand on its head.
  const way = wall.beds ? 0 : unit(own, 11), lies = way > 0.72;
  const drawn = 0.94 + 0.42 * unit(own, 4), spare = 0.84 + 0.24 * unit(own, 5);
  const wide = scale * (wall.beds || lies ? drawn : spare), tall = scale * (wall.beds || lies ? spare : drawn);
  const high = (lies ? width * wide : height * tall) / 2, side = (lies ? height * tall : width * wide) / 2;
  // Most stand out a little and a few a great deal.
  const deep = scale * Math.min(1, RELIEF * wall.longest / depth) * (0.62 + 0.8 * unit(own, 6) ** 2);

  // The slope over all of its height, not just at its middle.
  const slope = ground.rise(Math.max(1.5, 0.84 * high / Math.hypot(1, ground.slope)));
  if (slope < need) return null;
  // Behind falling water the wall is worn flat: what stood out there would part it.
  // (nor are the walls of its gorge so high that a slab as large as they would sit on them)
  const fall = p.landform?.flow ? fallNear(p, _up) : null; if (fall && (size > 0.5 * fall.high || behindFall(p, _up, 0.3 * size))) return null;
  // On a slope that nearly holds its soil it only breaks the surface.
  const bare = 0.34 + 0.2 * smooth(GENTLE, 1.5, slope) + 0.46 * unit(own, 13) ** 1.6;
  // What stands out does so at its head, as a ledge: its foot stays in the
  // hillside, or it would hang there with its underside showing.
  const lean = 0.01 + 0.06 * unit(own, 9) + Math.max(0, bare - 0.5) * depth * deep / high;
  const pitch = Math.min(1.54, Math.atan(slope) + lean * (1 - 0.7 * smooth(1.2, 3.5, slope)));
  const most = 0.8 * depth * deep;
  let sunk = settle(ground, pitch, 0.9 * high, 0.84 * side, most);
  if (sunk === Infinity) return null;

  _out.copy(_fall).multiplyScalar(-Math.sin(pitch)).addScaledVector(_up, Math.cos(pitch));
  _rise.copy(_fall).multiplyScalar(Math.cos(pitch)).addScaledVector(_up, Math.sin(pitch));
  const stands = p.height(_v.copy(_up), p.fullMaxFreq), from = p.R + stands;
  // The lattice is too wide to answer for the ends of the larger ones, and
  // one that hangs in the air shows where the scan was cut off.
  if (tier.least > 20) for (const [u, v] of ENDS) {
    _v.copy(_up).multiplyScalar(from).addScaledVector(_rise, 0.9 * v * high).addScaledVector(_level, 0.84 * u * side).addScaledVector(_out, -sunk);
    const r = _v.length();
    sunk += Math.max(0, (r - p.R - p.height(_v.divideScalar(r), p.fullMaxFreq)) / (Math.cos(pitch) + slope * Math.sin(pitch)));
    if (sunk > most) return null;
  }
  const proud = depth * deep * (bare - 0.5) - sunk;
  // The beds of a country all dip one way.
  const dip = 0.16 * (unit(country, 2) - 0.5) + (tier.turn ?? (wall.beds ? 0.13 : 0.36)) * (unit(own, 10) - 0.5);
  const roll = dip + (lies ? (way > 0.86 ? 0.5 : -0.5) * Math.PI : way > 0.44 ? Math.PI : 0), cos = Math.cos(roll), sin = Math.sin(roll);
  _along.copy(_level).multiplyScalar(cos).addScaledVector(_rise, sin);
  _rise.multiplyScalar(cos).addScaledVector(_level, -sin);
  if (unit(own, 12) < 0.5) _along.negate();
  _normal.copy(_fall).multiplyScalar(-slope).add(_up).normalize();
  const facing = _normal.dot(_out);
  return [scan, _up.x * from + _out.x * proud, _up.y * from + _out.y * proud, _up.z * from + _out.z * proud,
    _along.x * wide, _along.y * wide, _along.z * wide, _rise.x * tall, _rise.y * tall, _rise.z * tall, _out.x * deep, _out.y * deep, _out.z * deep,
    0, packGround(0.5 - 0.5 * proud / (depth * deep), -_normal.dot(_along) / facing, -_normal.dot(_rise) / facing),
    Math.hypot(width * wide, height * tall, depth * deep) / 2, unit(own, 14), stands, slope, proud];
}
