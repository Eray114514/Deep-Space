// What grows and lies between the sea and the turf of a living world.
//
// Going up a beach: sand that every wave washes; dry sand with the lines of
// weed the last high waters left on it, each at a height of its own; a few
// shoots; and then, all at once and along a ragged edge, the grass of the
// dunes. It stands in tufts on mounds with bare sand between them, thins out
// among the first shrubs (scrub-country.js), and leaves the turf to itself.
// Nothing is strewn evenly: the sea sorts by height, and grass catches the sand
// that more grass grows in. The bars of a river have a line of their own, of
// leaves and twigs, where its last flood stood.
//
// This runs in the worker that lays the stones (src/rock-horizon.js), a square
// of country at a time. The swamps, where nothing of this lies, have on the same
// lattices what is theirs: sedge and broad leaves on stalks in water to the knee, ferns
// on what stands out of it, the knees of the trees' roots, and the trees that have come down.
//
// What it lays is drawn from arm's length to a kilometre
// off by one list (shore-forms.js, materials/shore-wgsl.js): there is no near
// kind and no far kind to change over between, only fewer and broader blades.
import { Color, Matrix4, Quaternion, Vector3 } from '../../vendor/three.core.js';
import { packGround, packSoil, packTint } from '../rock-lanes.js';
import { soilColour } from '../rock-paint.js';
import { LOST } from '../rock-reach.js';
import { direction, mixBits } from './cell-grid.js';

export const SHORE_FORMS = ['marram', 'marram_seed', 'shoot', 'creeper', 'weed_mat', 'weed', 'trunk', 'log', 'bough', 'sedge', 'arum', 'fern', 'fallen', 'stump', 'knees', 'raft'];
const [MARRAM, SEED, SHOOT, CREEPER, MAT, WEED, TRUNK, LOG, BOUGH, SEDGE, ARUM, FERN, FALLEN, STUMP, KNEES, RAFT] = SHORE_FORMS.keys();

const CELL = 32, STEPS = 8, SIDE = STEPS + 3;
// Few and large tufts stand out to where they are a pixel tall, and more and
// more between them nearer by: each ring is a lattice of its own with `lanes`
// places to the side of a cell, `reach` metres about the eye.
export const SHORE_RINGS = [
  { shore: 'grass', cell: CELL, chunk: 4, lanes: 7, large: 1.18, reach: 1250, salt: 0x2c1b3c6d },
  { shore: 'grass', cell: CELL, chunk: 2, lanes: 14, large: 1, reach: 520, salt: 0x297a2d39 },
  { shore: 'grass', cell: CELL, chunk: 1, lanes: 28, large: 0.84, reach: 210, salt: 0x4cf5ad43 },
  { shore: 'weed', cell: CELL, chunk: 2, form: MAT, every: 1.15, reach: 680, salt: 0x38495ab5 },
  { shore: 'weed', cell: CELL, chunk: 1, form: WEED, every: 0.42, reach: 130, salt: 0x5a7d1c3b },
  { shore: 'drift', cell: CELL, chunk: 4, every: 6.5, reach: 1500, salt: 0x71e3a94f },
  { shore: 'flood', cell: CELL, chunk: 1, form: MAT, every: 0.62, reach: 210, salt: 0x1f83d9ab },
].map((ring) => ({ ...ring, kin: 7, radius: ring.reach }));

const DRIFT_SALT = SHORE_RINGS.find(({ shore }) => shore === 'drift').salt;

/** The worlds whose shores are dressed. */
export const hasShore = (planet) => Boolean(planet?.landform && planet.hasLiquid && !planet.pal?.mineral && (planet.type === 'lush' || planet.type === 'ocean'));

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const unit = (seed, k) => (mixBits((seed + Math.imul(k, 0x9e3779b9)) >>> 0) >>> 8) / 16777216;

// Metres over the sea at which weed is left by an ordinary high water, by the
// highest of a month and by the last storm, how wide each line wanders, and how
// much there is in it
const LINES = [[0.42, 0.10, 0.62], [0.86, 0.14, 0.85], [1.55, 0.24, 1.0]];
// ... and at which the highest seas have thrown up wood
const STRAND = [[1.0, 0.25, 0.30], [1.85, 0.40, 1]];

// Metres over a river at which its last flood left what it carried, and the greatest of the year
const FLOOD = [[0.20, 0.07, 0.55], [0.40, 0.10, 1]];

const lattice = () => new Float64Array(SIDE * SIDE);
const X = lattice(), Y = lattice(), Z = lattice(), H = lattice(), TILT = lattice(), SAND = lattice(), HELD = lattice(), RISE = lattice(), LINE = lattice(), BLOWN = lattice(), RIVER = lattice(), REL = lattice(), WOOD = lattice();
const at = (i, j) => (j + 1) * SIDE + i + 1;
const _d = new Vector3(), _up = new Vector3(), _root = new Vector3(), _along = new Vector3(), _side = new Vector3(), _size = new Vector3();
const _n = new Vector3(), _colour = new Color(), CREEPING = [0.090, 0.132, 0.048];
const _m = new Matrix4(), _q = new Quaternion(), _turn = new Quaternion(), _y = new Vector3(0, 1, 0), _axes = new Matrix4();

const QUICK = [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]];

// The ground of a cell on a lattice of four metres, and how much of it is sand,
// term by term as it is painted (land-cover-wgsl.js, the beaches). Nothing where
// the shore has nothing to say: `most` is as high over the sea as it may, for
// what is left by the water.
function survey(p, { face, x, y, n }, most = Infinity) {
  const sea = p.seaLevel, { R } = p, field = (u, v, w) => p.fieldAt(u, v, w);
  let low = Infinity, high = -Infinity;
  for (const [s, t] of QUICK) {
    const h = p.height(direction(face, x + s, y + t, n, _d), p.fullMaxFreq) - sea;
    if (h < low) low = h;
    if (h > high) high = h;
    if (h > 30 || h < -16) return null;
  }
  const slack = (high - low) * 0.3;
  if (high + slack < 0.2 || low - slack > Math.min(most, 7.4)) return null;
  direction(face, x + 0.5, y + 0.5, n, _d);
  const mx = _d.x * R, my = _d.y * R, mz = _d.z * R, sheltered = field(mx * 0.00071 + 13.6, my * 0.00071 + 13.6, mz * 0.00071 + 13.6), top = mix(1.7, 6.0, 1 - sheltered);
  if (low - slack > top + 1.3 || low - slack > 0.9 && p.groundAt(_d).river < 14) return null;
  const a = field(mx * 0.00041 + 5.3, my * 0.00041 + 5.3, mz * 0.00041 + 5.3), step = CELL / STEPS;
  for (let j = -1; j <= STEPS + 1; j++) for (let i = -1; i <= STEPS + 1; i++) {
    const o = at(i, j);
    direction(face, x + i / STEPS, y + j / STEPS, n, _d);
    const g = p.groundAt(_d);
    X[o] = _d.x; Y[o] = _d.y; Z[o] = _d.z; H[o] = g.h - sea; RIVER[o] = g.river;
  }
  const wave = (o, metres, k) => { const f = R / metres; return p.nC.noise(X[o] * f + k, Y[o] * f - 0.7 * k, Z[o] * f + 1.9 * k); };
  let any = 0;
  for (let j = 0; j <= STEPS; j++) for (let i = 0; i <= STEPS; i++) {
    const o = at(i, j), h = H[o], tilt = TILT[o] = Math.hypot(H[o + 1] - H[o - 1], H[o + SIDE] - H[o - SIDE]) / (2 * step);
    RISE[o] = SAND[o] = HELD[o] = 0; LINE[o] = 1;
    if (h > top + 1.3 || h < -1) { RISE[o] = h > 0 ? 9 : -1; continue; }
    const px = X[o] * R, py = Y[o] * R, pz = Z[o] * R, b = field(py * 0.0027 + a * 1.6, pz * 0.0027 + a * 1.6, px * 0.0027 + a * 1.6);
    const c = field(pz * 0.017 + b * 1.3, px * 0.017 + b * 1.3, py * 0.017 + b * 1.3), d = field(px * 0.094 + c * 1.1, py * 0.094 + c * 1.1, pz * 0.094 + c * 1.1);
    const broken = (b - 0.5) * 0.55 + (c - 0.5) * 0.6 + (d - 0.5) * 0.45, river = RIVER[o];
    const s = RISE[o] = (h + broken * 1.6) / top, wet = Math.max(ramp(30, 190, river), 1 - ramp(0, 0.9, h));
    const sand = SAND[o] = (1 - ramp(0.5, 1, s)) * (1 - ramp(0.22, 0.46, tilt)) * wet;
    const stony = clamp(ramp(0.10, 0.26, tilt + 0.10 * (sheltered - 0.5)) + 0.8 * ramp(top * 0.3, top * 0.55, h) * ramp(0.5, 0.7, c), 0, 1);
    HELD[o] = (1 - ramp(0.34, 0.60, tilt)) * (1 - 0.72 * stony * sand) * wet * ramp(0.75, 1.15, h);
    LINE[o] = 0.36 + 0.24 * wave(o, 37, 11.3);
    BLOWN[o] = 1 - 0.9 * ramp(0.20, 0.46, wave(o, 26, 41.9) - 0.25 * (1 - sand));
    if (h > 0) any = Math.max(any, sand);
  }
  return any > 0.01 ? { top, sheltered } : null;
}

// The same lattice for a cell with a river in it, or nothing
function surveyRiver(p, { face, x, y, n }) {
  const sea = p.seaLevel;
  if (p.groundAt(direction(face, x + 0.5, y + 0.5, n, _d)).river > CELL) return null;
  let low = Infinity, high = -Infinity;
  for (let j = -1; j <= STEPS + 1; j++) for (let i = -1; i <= STEPS + 1; i++) {
    const o = at(i, j), g = p.groundAt(direction(face, x + i / STEPS, y + j / STEPS, n, _d));
    X[o] = _d.x; Y[o] = _d.y; Z[o] = _d.z; H[o] = g.h - sea; RIVER[o] = g.river; REL[o] = g.river < 45 ? g.rel : 9;
    low = Math.min(low, REL[o]); high = Math.max(high, REL[o]);
  }
  if (low > 0.6 || high < 0.1) return null;
  for (let j = 0; j <= STEPS; j++) for (let i = 0; i <= STEPS; i++) { const o = at(i, j); TILT[o] = Math.hypot(H[o + 1] - H[o - 1], H[o + SIDE] - H[o - SIDE]) / (2 * CELL / STEPS); }
  return { river: true };
}

// What the wood of a swamp takes up of the ground, in metres at a size of one: from where to
// where along it, and to either side
export const LIES = { [TRUNK]: [-2.9, 3.9, 0.36], [LOG]: [-1.5, 1.5, 0.18], [BOUGH]: [-1.0, 1.9, 0.52], [FALLEN]: [-4.1, 4.1, 0.38], [STUMP]: [0, 0, 1.0] };
// ... how far beyond that a place is, across the ground; and whether two of them would run through one another
const off = new Vector3();
function besideWood(wood, x, y, z) {
  off.set(x - wood.x, y - wood.y, z - wood.z);
  const u = off.dot(wood.run), [from, to, half] = LIES[wood.form];
  return Math.hypot(Math.max(from * wood.scale - u, u - to * wood.scale, 0), off.dot(wood.across)) - half * wood.scale;
}
function clash(a, b) {
  const [from, to, half] = LIES[b.form], many = Math.ceil((to - from) * b.scale / 0.35);
  if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 14) return false;
  for (let k = 0; k <= many; k++) {
    const u = many ? mix(from, to, k / many) * b.scale : 0;
    if (besideWood(a, b.x + b.run.x * u, b.y + b.run.y * u, b.z + b.run.z * u) < half * b.scale + 0.06) return true;
  }
  return false;
}

// The same lattice for a cell in a swamp, or nothing where no part of it is water to the knee or the bank of it
function surveySwamp(p, { face, x, y, n }) {
  let low = Infinity, high = -Infinity;
  for (let j = -1; j <= STEPS + 1; j++) for (let i = -1; i <= STEPS + 1; i++) {
    const o = at(i, j), g = p.groundAt(direction(face, x + i / STEPS, y + j / STEPS, n, _d));
    X[o] = _d.x; Y[o] = _d.y; Z[o] = _d.z; H[o] = g.h - p.seaLevel; REL[o] = g.marsh > 0.3 ? g.rel : 9; WOOD[o] = g.carr;
    low = Math.min(low, REL[o]); high = Math.max(high, REL[o]);
  }
  return low < 0.8 && high > -2.4;
}

// Between the nodes about a place, `s` and `t` of a cell across and up
let o0 = 0, u0 = 0, v0 = 0;
function stand(s, t) {
  const i = Math.min(STEPS - 1, Math.floor(s * STEPS)), j = Math.min(STEPS - 1, Math.floor(t * STEPS));
  o0 = at(i, j); u0 = s * STEPS - i; v0 = t * STEPS - j;
}
const here = (list) => (list[o0] * (1 - u0) + list[o0 + 1] * u0) * (1 - v0) + (list[o0 + SIDE] * (1 - u0) + list[o0 + SIDE + 1] * u0) * v0;

// How high the ground is there. Where it bends within a square of the lattice, as the
// little swells behind a beach do, it is asked itself.
const BENDS = new Float64Array(SIDE * SIDE);
function seat(p, dir) {
  if (Number.isNaN(BENDS[o0])) {
    const c = o0 + SIDE + 1; _d.set(X[o0] + X[c], Y[o0] + Y[c], Z[o0] + Z[c]).normalize();
    BENDS[o0] = p.height(_d, p.fullMaxFreq) - p.seaLevel - (H[o0] + H[o0 + 1] + H[o0 + SIDE] + H[c]) / 4;
  }
  return Math.abs(BENDS[o0]) < 0.05 ? here(H) : p.height(dir, p.fullMaxFreq) - p.seaLevel;
}

/**
 * How likely dune grass is to stand at the place last asked about: `deep`, how
 * far into a mound of it that lies, and `young` where only a shoot would be.
 */
const grown = { deep: 0, young: 0 };
function duneGrass(p, dir) {
  const s = here(RISE), held = here(HELD), sand = here(SAND);
  if (held < 0.02 || sand < 0.04 || s < 0.08) return 0;
  const f = p.R / 10.5, g = p.R / 3.6, mound = p.nC.noise(dir.x * f + 3.1, dir.y * f - 2.2, dir.z * f + 5.9) + 0.5 * p.nC.noise(dir.x * g + 27.7, dir.y * g - 19.4, dir.z * g + 52.6);
  // From where it first stands, in shares of the height the sand comes to, up to
  // where that gives way to turf, which is not its country
  const line = here(LINE), ends = ramp(0.04, 0.42, sand), dune = ramp(line, line + 0.13, s) * ends, clump = ramp(-0.42, 0.20, mound);
  grown.young = ramp(line - 0.30, line - 0.04, s) * (1 - dune) * ends;
  grown.deep = dune * clump;
  return held * Math.max(dune * here(BLOWN) * (0.10 + 0.90 * clump), 0.6 * grown.young * ramp(0.16, 0.52, mound));
}

// The way the ground faces in the square of the lattice last asked about
function lie(p, dir) {
  const r = p.R + p.seaLevel, from = (o, out) => out.set(X[o] * (r + H[o]) - X[o0] * (r + H[o0]), Y[o] * (r + H[o]) - Y[o0] * (r + H[o0]), Z[o] * (r + H[o]) - Z[o0] * (r + H[o0]));
  _n.crossVectors(from(o0 + 1, _d), from(o0 + SIDE, _side)).normalize();
  return _n.dot(dir) < 0 ? _n.negate() : _n;
}

// Fresh and long dried, the three sorts of weed there are
const WEEDS = [[[0.052, 0.043, 0.016], [0.120, 0.082, 0.050]], [[0.088, 0.036, 0.018], [0.135, 0.078, 0.048]], [[0.062, 0.078, 0.022], [0.215, 0.172, 0.112]]];

/** Lays the cells of one ring. `origin` is where the instances are counted from, `out` the lists of rock-horizon.js. */
export class ShoreSower {
  /** `first`: the number the scene knows the first of the forms by. `scanOf`: the mean colour of the scan on a kind of ground. */
  constructor(planet, first, scanOf) {
    this.planet = planet;
    this.first = first;
    this.scanOf = scanOf;
    this.falls = new Map(); this.strews = new Map(); this.woods = new Map();
  }

  build(ring, cell, origin, out) {
    const { planet: p } = this, swamp = p.groundAt(direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _d)).marsh > 0.5;
    if (swamp) { const own = { grass: 'reeds', drift: 'sunk' }[ring.shore]; if (own) this.swamp(own, ring, cell, origin, out); return; }
    const shore = ring.shore === 'flood' ? surveyRiver(p, cell) : survey(p, cell, { weed: 2.3, drift: 3.0 }[ring.shore] ?? Infinity);
    if (!shore) return;
    const { face, x, y } = cell, middle = at(STEPS / 2, STEPS / 2), h = Math.max(0.3, H[middle]) + p.seaLevel;
    this.seed = mixBits((Math.imul(face + 1, 0x9e3779b1) ^ Math.imul(x, 0x85ebca77) ^ Math.imul(y, 0xc2b2ae3d) ^ p.intSeed ^ ring.salt) >>> 0);
    _up.set(X[middle], Y[middle], Z[middle]).normalize();
    this.moist = p.landMoisture(_up);
    this.snow = p.snowWeightAt(_up, h);
    if (this.snow > 0.5) return;
    this.soil = packSoil(soilColour(p, _up, h, this.scanOf('shore'), _colour));
    this[ring.shore](ring, cell, shore, origin, out);
  }

  // `up`: which way it stands; `along`: a direction its long side lies in, if it has to
  // `reach`: how far off it is seen, if not as far as the ring goes; `under`: metres of water over its root
  place(form, ring, root, { up, along = null, turn, scale, tall, tint, bright, dry, reach = ring.reach, under = 0 }, origin, out) {
    if (along) _along.copy(along); else _along.set(-up.y, up.x, 0.001);
    _along.addScaledVector(up, -_along.dot(up)).normalize();
    _side.crossVectors(up, _along);
    _q.setFromRotationMatrix(_axes.makeBasis(_side, up, _along)).multiply(_turn.setFromAxisAngle(_y, turn));
    // how the ground climbs along its own two sides
    const climb = (v) => -_n.dot(v.applyQuaternion(_q)) / _n.dot(up), sx = climb(_side.set(1, 0, 0)), sz = climb(_along.set(0, 0, 1));
    _m.compose(_d.set(root.x - origin[0], root.y - origin[1], root.z - origin[2]), _q, _size.set(scale, tall, scale));
    const e = _m.elements;
    e[3] = -reach / LOST; e[7] = this.soil; e[11] = dry; e[15] = packGround(under, sx, sz);
    for (let i = 0; i < 16; i++) out.lanes.push(e[i]);
    packTint(tint[0] * bright, tint[1] * bright, tint[2] * bright, ring.kin, out.tints, out.tints.length);
    out.kinds.push(this.first + form);
  }

  swamp(own, ring, cell, origin, out) {
    const { planet: p } = this, { face, x, y, n } = cell;
    // (from further off than the second lattice goes the ground is painted as what stands on it)
    if (own === 'reeds' && (ring.lanes < 14 || !surveySwamp(p, cell))) return;
    this.seed = mixBits((Math.imul(face + 1, 0x9e3779b1) ^ Math.imul(x, 0x85ebca77) ^ Math.imul(y, 0xc2b2ae3d) ^ p.intSeed ^ ring.salt) >>> 0);
    direction(face, x + 0.5, y + 0.5, n, _up); this.moist = p.landMoisture(_up);
    const h = p.seaLevel + 1; this.snow = p.snowWeightAt(_up, h); if (this.snow > 0.5) return;
    this.soil = packSoil(soilColour(p, _up, h, this.scanOf('shore'), _colour)); _n.copy(_up);
    this[own](ring, cell, origin, out);
  }

  // Sedge from the top of a bank out into water to the knee. Under the trees there is less of
  // it: stands of broad dark leaves on stalks have the shallows, and ferns what is over them.
  reeds(ring, { face, x, y, n }, origin, out) {
    const { planet: p, seed, snow } = this, { lanes, large } = ring, { nC, nD, R } = p, cold = ramp(0.62, 0.86, Math.abs(_up.y)), country = 0.96 * (1 - ramp(0.15, 0.5, snow));
    const wave = (N, metres, k) => { const f = R / metres; return N.noise(_up.x * f + k, _up.y * f - 0.7 * k, _up.z * f + 1.9 * k); };
    const woods = this.around({ face, x, y, n }, (c) => this.felled(c));
    for (let lane = 0; lane < lanes * lanes; lane++) {
      const own = mixBits((seed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0), roll = unit(own, 0);
      if (roll >= country) continue;
      const s = (lane % lanes + unit(own, 1)) / lanes, t = (Math.floor(lane / lanes) + unit(own, 2)) / lanes;
      stand(s, t);
      const rel = here(REL), wood = here(WOOD);
      if (rel < (lanes === 28 ? -2.4 : -0.45) || rel > 0.85) continue;
      direction(face, x + s, y + t, n, _up);
      const aside = woods.length ? this.clearOf(woods, _up, R + p.seaLevel + here(H)) : Infinity;
      if (aside < 0.06) continue;
      // Still water over a foot deep has mats of floating leaves: broad drifts that the wind has
      // pushed together, with bays and lanes in them and a few that have come loose about them
      if (lanes === 28 && rel < -0.16) {
        const drift = wave(nD, 27, 131.7) + 0.50 * wave(nC, 8.5, 149.3) + 0.26 * wave(nD, 2.9, 163.1), mat = ramp(0.16, 0.26, drift) * (1 - cold) * (1 - 0.45 * ramp(0.5, 0.95, wood)) * ramp(-0.16, -0.26, rel);
        if (unit(own, 21) < Math.max(mat, 0.05 * ramp(-0.10, 0.16, drift) * (1 - cold)) && aside > 0.55) {
          const grownUp = mix(0.62, 1.08, ramp(0.18, 0.48, drift)) * (0.86 + 0.28 * unit(own, 5)), pale = unit(own, 15); _n.copy(_up);
          this.place(RAFT, ring, _root.copy(_up).multiplyScalar(R + p.seaLevel + here(H) - 0.02), { up: _up, turn: unit(own, 9) * 2 * Math.PI, scale: 0.92 + 0.30 * unit(own, 8), tall: grownUp, bright: 0.82 + 0.34 * unit(own, 7),
            dry: clamp(0.12 + 0.35 * (unit(own, 6) - 0.5), 0, 1), tint: [mix(0.022, 0.044, pale), mix(0.056, 0.084, pale), 0.014], under: 0.02 }, origin, out);
          continue;
        }
      }
      if (rel < -0.45) continue;
      const lot = wave(nD, 31, 4.1) + 0.55 * wave(nC, 9.5, 11.3), other = wave(nC, 26, 23.7) + 0.5 * wave(nD, 8.2, 37.1), third = wave(nC, 15, 51.3) + 0.6 * wave(nD, 4.6, 67.9);
      if (lanes === 14 && unit(own, 11) < 0.045 * ramp(0.45, 0.75, wood) * ramp(-0.1, 0.4, third) * ramp(-0.70, -0.40, rel) * (1 - ramp(0.02, 0.20, rel))) {
        const size = 0.85 + 0.75 * unit(own, 12), old = unit(own, 13); _n.copy(_up);
        if (aside < 1.15 * size) continue;
        this.place(KNEES, ring, _root.copy(_up).multiplyScalar(R + p.seaLevel + here(H)), { up: _up, turn: unit(own, 9) * 2 * Math.PI, scale: size, tall: size * (0.8 + 0.5 * unit(own, 14)), bright: 0.8 + 0.4 * unit(own, 7), dry: rel < 0 ? -1 : -1.02,
          tint: [mix(0.074, 0.110, old), mix(0.058, 0.090, old), mix(0.042, 0.068, old)] }, origin, out);
        continue;
      }
      // (in tussocks and clumps, with black water between them)
      const stools = ramp(-0.30, 0.12, wave(nD, 3.4, 81.7) + 0.5 * wave(nC, 1.5, 93.1));
      const sedge = ramp(-0.34, -0.06, rel) * (1 - ramp(0.45, 0.85, rel)) * ramp(mix(-0.50, 0.04, wood), mix(-0.10, 0.46, wood), lot) * mix(1, stools, mix(0.55, 0.85, wood));
      const arum = (1 - cold) * ramp(-0.45, -0.24, rel) * (1 - ramp(0.0, 0.16, rel)) * ramp(mix(0.46, 0.22, wood), mix(0.72, 0.54, wood), other) * stools;
      const fern = (1 - 0.7 * cold) * ramp(0.03, 0.14, rel) * ramp(mix(0.46, -0.02, wood), mix(0.78, 0.36, wood), third) * mix(0.35, 1, stools), frond = fern > Math.max(sedge, arum);
      if (roll >= country * Math.max(sedge, arum, fern)) continue;
      // (the two grow in among one another)
      const broad = !frond && unit(own, 16) * (arum + sedge) < arum, edge = frond ? fern : Math.max(arum, sedge), dry = clamp(0.10 + 0.25 * ramp(0.1, 0.5, rel) + 0.3 * (unit(own, 6) - 0.5) + 0.25 * cold, 0, 1);
      const tall = large * (broad ? 0.52 + 0.74 * unit(own, 5) ** 1.3 : (0.62 + 0.38 * edge) * (0.78 + 0.46 * unit(own, 5))), tint = broad ? [mix(0.022, 0.044, unit(own, 15)), mix(0.054, 0.082, unit(own, 15)), 0.015] : frond ? [mix(0.058, 0.090, dry), mix(0.112, 0.118, dry), mix(0.026, 0.034, dry)] : [mix(0.088, 0.128, dry), mix(0.142, 0.150, dry), mix(0.034, 0.052, dry)];
      // (none of them grows through what lies there: its leaves have room to come up beside it)
      if (aside < tall * (frond ? 0.55 : broad ? 0.52 : 0.30)) continue;
      lie(p, _up); if (rel < 0) _n.copy(_up);
      this.place(frond ? FERN : broad ? ARUM : SEDGE, ring, _root.copy(_up).multiplyScalar(R + p.seaLevel + here(H) + clamp(rel, -0.30, 0) - 0.04), { up: _up, turn: unit(own, 9) * 2 * Math.PI,
        scale: tall * (0.9 + 0.35 * unit(own, 8)), tall, bright: 0.78 + 0.42 * unit(own, 7), dry, tint, reach: Math.min(ring.reach, frond || broad ? 250 : 330), under: rel < 0 ? 0.04 - Math.max(rel, -0.30) : 0 }, origin, out);
    }
  }

  // Every cell about one, itself among them, and what `tell` has of each
  around({ face, x, y, n }, tell) {
    const all = [];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (x + i >= 0 && y + j >= 0 && x + i < n && y + j < n) all.push(...tell({ face, x: x + i, y: y + j, n }));
    return all;
  }

  // What is worked out of a cell once and asked for by all its neighbours
  once(store, { face, x, y }, make) {
    const key = face + ':' + x + ':' + y; let found = store.get(key);
    if (!found) { if (store.size > 4000) store.clear(); store.set(key, found = make()); }
    return found;
  }

  clearOf(woods, up, r) {
    let least = Infinity;
    for (const wood of woods) least = Math.min(least, besideWood(wood, up.x * r, up.y * r, up.z * r));
    return least;
  }

  // A piece of wood on the ground about `root`, `aside` metres off along and across the way `turn` 0 has
  wood(form, root, h, turn, scale, aside = null) {
    const { R } = this.planet, along = new Vector3(-root.y, root.x, 0.001), across = new Vector3();
    along.addScaledVector(root, -along.dot(root)).normalize(); across.crossVectors(root, along);
    const at = root.clone().multiplyScalar(R + h), c = Math.cos(turn), s = Math.sin(turn);
    if (aside) at.addScaledVector(across, aside[0]).addScaledVector(along, aside[1]);
    return { form, root, h, turn, scale, x: at.x, y: at.y, z: at.z, run: across.clone().multiplyScalar(c).addScaledVector(along, -s), across: across.multiplyScalar(s).addScaledVector(along, c) };
  }

  // Where a tree may have come down in a cell
  falling(cell) {
    return this.once(this.falls, cell, () => {
      const { planet: p } = this, { face, x, y, n } = cell, lanes = 3, all = [], up = new Vector3();
      const seed = mixBits((Math.imul(face + 1, 0x9e3779b1) ^ Math.imul(x, 0x85ebca77) ^ Math.imul(y, 0xc2b2ae3d) ^ p.intSeed ^ DRIFT_SALT) >>> 0);
      for (let lane = 0; lane < lanes * lanes; lane++) {
        const own = mixBits((seed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0);
        if (unit(own, 0) >= 0.36) continue;
        direction(face, x + (lane % lanes + unit(own, 1)) / lanes, y + (Math.floor(lane / lanes) + unit(own, 2)) / lanes, n, up);
        const g = p.groundAt(up);
        if (!(g.marsh > 0.5) || g.rel < -0.9 || g.rel > 0.35 || unit(own, 0) >= mix(0.05, 0.36, g.carr)) continue;
        const lot = unit(own, 3), form = lot < 0.46 ? FALLEN : lot < 0.62 ? TRUNK : lot < 0.88 ? STUMP : LOG;
        all.push({ ...this.wood(form, up.clone(), g.h, unit(own, 5) * 2 * Math.PI, (form === LOG ? 0.9 : 0.85) + (form === LOG ? 0.8 : 0.7) * unit(own, 21)), own, over: Math.max(0, -g.rel), old: unit(own, 22), lit: unit(own, 26) });
      }
      return all;
    });
  }

  // The trees that have come down lie where they fell, half under, with their boughs beside
  // them: none through another. Of two that would, the one stays that has the higher number.
  felled(cell) {
    return this.once(this.woods, cell, () => {
      const near = this.around(cell, (c) => this.strewn(c));
      return this.strewn(cell).filter((wood) => !wood.side || !near.some((other) => other.side && other.own > wood.own && clash(other, wood)));
    });
  }
  strewn(cell) {
    return this.once(this.strews, cell, () => {
      const near = this.around(cell, (c) => this.falling(c)), stays = (wood) => !near.some((other) => other.own > wood.own && clash(other, wood)), all = this.falling(cell).filter(stays), leads = near.filter((wood) => stays(wood));
      for (const lead of [...all]) {
        const { own } = lead, many = Math.floor(2.4 * unit(own, 4));
        for (let i = 1; i <= many; i++) for (let k = 0; k < 6; k++) {
          const die = (q) => unit(own, 40 + 90 * i + 9 * k + q), form = unit(own, 20 + 9 * i) < 0.3 ? LOG : BOUGH, scale = 0.9 + 0.8 * unit(own, 21 + 9 * i);
          const u = (die(0) - 0.5) * 7, v = (die(1) < 0.5 ? -1 : 1) * (0.5 + 2.1 * die(2)), c = Math.cos(lead.turn), s = Math.sin(lead.turn);
          const piece = this.wood(form, lead.root, lead.h, lead.turn + 1.5 * (die(3) - 0.5) + (die(4) < 0.5 ? Math.PI : 0), scale, [u * c + v * s, v * c - u * s]);
          if ([...all, ...leads].some((other) => clash(other, piece) || clash(piece, other))) continue;
          all.push({ ...piece, own, side: true, over: lead.over, old: unit(own, 22 + 9 * i), lit: unit(own, 26 + 9 * i) });
          break;
        }
      }
      return all;
    });
  }

  sunk(ring, cell, origin, out) {
    for (const { form, root, x, y, z, turn, scale, over, old, lit } of this.felled(cell)) {
      // (its base is on the bed where the water is shallow, and hangs from its own boughs where it is not)
      const under = Math.min(over, 0.30 * scale); _n.copy(root);
      this.place(form, ring, _root.set(x, y, z).addScaledVector(root, -under), { up: root, turn, scale, tall: scale, bright: 0.75 + 0.5 * lit, dry: -1 - Math.min(0.95, under),
        tint: [mix(0.066, 0.115, old), mix(0.054, 0.098, old), mix(0.040, 0.076, old)] }, origin, out);
    }
  }

  grass(ring, { face, x, y, n }, shore, origin, out) {
    BENDS.fill(NaN);
    const { planet: p, seed, moist, snow } = this, { lanes, large } = ring, f = p.R / 41;
    const country = 0.93 * (1 - ramp(0.15, 0.5, snow)) * mix(0.4, 1, ramp(-0.75, -0.35, moist)), warm = 1 - ramp(0.62, 0.74, Math.abs(_up.y));
    const parched = 1 - ramp(-0.45, 0.2, moist);
    for (let lane = 0; lane < lanes * lanes; lane++) {
      const own = mixBits((seed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0), roll = unit(own, 0);
      if (roll >= country) continue;
      const s = (lane % lanes + unit(own, 1)) / lanes, t = (Math.floor(lane / lanes) + unit(own, 2)) / lanes;
      stand(s, t);
      if (here(HELD) * country <= roll) continue;
      direction(face, x + s, y + t, n, _up);
      if (roll >= country * duneGrass(p, _up)) continue;
      const { deep } = grown, young = grown.young > 0.5 && lanes > 7, creeps = lanes > 7 && deep < 0.5 && unit(own, 3) < 0.34 * warm;
      const form = creeps ? CREEPER : young ? SHOOT : unit(own, 4) < 0.16 + 0.34 * ramp(-0.1, 0.4, p.nD.noise(_up.x * f, _up.y * f, _up.z * f)) ? SEED : MARRAM;
      const tall = large * (creeps ? 0.8 + 0.5 * unit(own, 5) : young ? 0.6 + 0.4 * unit(own, 5) : (0.56 + 0.44 * deep) * (0.78 + 0.5 * unit(own, 5)));
      const dry = clamp(0.30 + 0.45 * parched + 0.5 * (unit(own, 6) - 0.5), 0, 1);
      const high = seat(p, _up); lie(p, _up);
      // (set a finger's breadth into the sand it has gathered)
      this.place(form, ring, _root.copy(_up).multiplyScalar(p.R + p.seaLevel + high - 0.03), { up: _up, turn: unit(own, 9) * 2 * Math.PI,
        scale: tall * (0.9 + 0.35 * unit(own, 8)), tall, bright: 0.82 + 0.36 * unit(own, 7), dry, tint: creeps ? CREEPING : [mix(0.082, 0.138, dry), mix(0.124, 0.156, dry), mix(0.042, 0.062, dry)] }, origin, out);
    }
  }

  // Along each line that the water has left, piece by piece, from one side of a
  // square of the lattice to another. `lay` hears of every place: where it is, how
  // high, which way is up the beach and which along it, and how steep it is there.
  // By a `river` the lines run by the height over its water, not over the sea.
  along(ring, lines, { sheltered, river = false }, lay) {
    const RISEN = river ? REL : H;
    const { planet: p, seed } = this, { R, seaLevel: sea } = p, a = new Vector3(), b = new Vector3(), dir = new Vector3(), up = new Vector3(), run = new Vector3();
    const level = [0, 0, 0, 0], exposed = river ? 1 : 1.25 - 0.6 * sheltered, high = lines.at(-1)[0] * exposed + 0.75;
    const wave = this.wave = (d, metres, k) => { const f = R / metres; return p.nD.noise(d.x * f + k, d.y * f + 1.3 * k, d.z * f - 0.6 * k); };
    lines.forEach(([height, wander, much], line) => {
      const over = (o) => { dir.set(X[o], Y[o], Z[o]); return RISEN[o] - height * exposed - wander * (wave(dir, 13, 5 + line * 17) + 0.5 * wave(dir, 4.3, 9 + line * 17)); };
      for (let j = 0; j < STEPS; j++) for (let i = 0; i < STEPS; i++) {
        const o = at(i, j), corners = [o, o + 1, o + SIDE + 1, o + SIDE];
        if (TILT[o] > (river ? 0.2 : 0.4) || Math.min(RISEN[o], RISEN[o + 1], RISEN[o + SIDE], RISEN[o + SIDE + 1]) > high || Math.max(RISEN[o], RISEN[o + 1], RISEN[o + SIDE], RISEN[o + SIDE + 1]) < 0.1) continue;
        corners.forEach((c, k) => { level[k] = over(c); });
        const ends = [];
        for (let k = 0; k < 4 && ends.length < 2; k++) {
          const f = level[k], g = level[(k + 1) & 3];
          if ((f < 0) === (g < 0)) continue;
          const w = f / (f - g), c = corners[k], e = corners[(k + 1) & 3];
          ends.push([mix(X[c], X[e], w), mix(Y[c], Y[e], w), mix(Z[c], Z[e], w), mix(H[c], H[e], w)]);
        }
        if (ends.length < 2) continue;
        a.fromArray(ends[0]).normalize(); b.fromArray(ends[1]).normalize();
        stand((i + 0.5) / STEPS, (j + 0.5) / STEPS);
        dir.copy(a).add(b).normalize();
        // uphill, along the level; and whether the sea has come here: it lies
        // at the foot of the slope, as far off as that is gentle
        const lean = lie(p, dir).dot(dir), tilt = Math.max(0.012, Math.sqrt(1 - lean * lean) / lean);
        up.copy(dir).multiplyScalar(lean).sub(_n).normalize();
        const down = Math.min(60, 1.5 * height * exposed / tilt);
        if (river ? here(RIVER) > 34 : p.height(_d.copy(dir).addScaledVector(up, -down / R).normalize(), p.fullMaxFreq) - sea > 0.12) continue;
        const own = mixBits((seed ^ Math.imul(o * 4 + line + 1, 0x165667b1)) >>> 0), many = Math.floor(a.distanceTo(b) * R / ring.every + unit(own, 0));
        run.copy(b).sub(a).normalize();
        for (let k = 0; k < many; k++) {
          const dice = (q) => unit(own, 10 + k * 40 + q), s = dice(0), h = mix(ends[0][3], ends[1][3], s);
          if (h < 0.12) continue;
          dir.copy(a).lerp(b, s).normalize();
          lay({ dir, h, up, run, tilt, line, wander, much, dice });
        }
      }
    });
  }

  weed(ring, cell, shore, origin, out) {
    const base = this.planet.R + this.planet.seaLevel, mat = ring.form === MAT;
    this.along(ring, LINES, shore, ({ dir, h, up, run, tilt, line, wander, much, dice }) => {
      if (dice(1) >= ramp(-0.26, 0.20, this.wave(dir, 58, 71 + line * 9) + 0.55 * this.wave(dir, 9, 33 + line * 9)) * much) return;
      // off the line by a little, more of it above than below: it was thrown there
      const off = (dice(2) + dice(3) - 0.86) * (mat ? 0.5 : 1.1) * (0.6 + wander * 3), dry = clamp(line * 0.42 + 0.5 * (dice(4) - 0.5), 0, 1);
      const [fresh, old] = WEEDS[dice(5) < 0.55 ? 0 : dice(5) < 0.8 ? 1 : 2], scale = mat ? 0.75 + 0.6 * dice(6) : 0.6 + 0.8 * dice(6);
      this.place(ring.form, ring, _root.copy(dir).multiplyScalar(base + h + off * tilt).addScaledVector(up, off), { up: _n, along: run, turn: Math.PI / 2 + (mat ? 0.5 : 2.4) * (dice(4) - 0.5),
        scale, tall: scale * (0.7 + 0.6 * much), bright: 0.75 + 0.5 * dice(7), dry, tint: fresh.map((v, q) => mix(v, old[q], dry)) }, origin, out);
    });
  }

  // (the lattice is too wide for a narrow bank)
  dry(dir) { const g = this.planet.groundAt(dir); return g.rel > 0.10 && g.rel < 0.75; }

  // Leaves, twigs and bark, felted together where the water stood longest
  flood(ring, cell, shore, origin, out) {
    const base = this.planet.R + this.planet.seaLevel;
    this.along(ring, FLOOD, shore, ({ dir, h, up, run, tilt, much, dice }) => {
      if (dice(1) >= ramp(-0.30, 0.22, this.wave(dir, 31, 23) + 0.6 * this.wave(dir, 6.5, 57)) * much || !this.dry(dir)) return;
      const off = (dice(2) + dice(3) - 1) * 0.55, old = dice(4), scale = 0.40 + 0.45 * dice(6);
      this.place(ring.form, ring, _root.copy(dir).multiplyScalar(base + h + off * tilt + 0.015).addScaledVector(up, off), { up: _n, along: run, turn: Math.PI / 2 + 0.7 * (dice(5) - 0.5),
        scale, tall: scale * 0.8, bright: 0.75 + 0.5 * dice(7), dry: 0.4 + 0.6 * old, tint: [mix(0.100, 0.185, old), mix(0.072, 0.155, old), mix(0.043, 0.112, old)] }, origin, out);
    });
  }

  // Wood floats in together and lies together: long stretches with next to
  // none, and then heaps of it, the large pieces along the beach as the waves
  // turned them and the small ones against them
  drift(ring, cell, shore, origin, out) {
    const base = this.planet.R + this.planet.seaLevel;
    this.along(ring, STRAND, shore, ({ dir, h, up, run, tilt, much, dice }) => {
      const heap = ramp(0.02, 0.42, this.wave(dir, 230, 131) + 0.45 * this.wave(dir, 47, 97));
      if (dice(1) >= (0.07 + 0.75 * heap) * much) return;
      const many = 1 + Math.floor(3.4 * heap * dice(2) + 0.3), lead = dice(3) < 0.42 ? TRUNK : LOG;
      for (let i = 0; i < many; i++) {
        const own = (q) => dice(8 + i * 8 + q), form = i ? (own(0) < 0.45 ? LOG : BOUGH) : lead, old = own(1);
        const off = i ? (own(2) - 0.4) * 2.2 : (own(2) - 0.5) * 0.8, by = i ? (own(3) - 0.5) * 5.5 : 0, scale = form === TRUNK ? 0.72 + 0.62 * own(4) : 0.70 + 0.75 * own(4);
        this.place(form, ring, _root.copy(dir).multiplyScalar(base + h + off * tilt - 0.02).addScaledVector(up, off).addScaledVector(run, by), { up: _n, along: run,
          turn: Math.PI / 2 + (own(5) < 0.5 ? Math.PI : 0) + (i ? 2.2 : 0.75) * (own(6) - 0.5), scale, tall: scale, bright: 0.80 + 0.42 * own(7), dry: old,
          tint: [mix(0.235, 0.420, old), mix(0.200, 0.392, old), mix(0.160, 0.345, old)] }, origin, out);
      }
    });
  }
}
