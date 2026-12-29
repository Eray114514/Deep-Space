// How trees are struck, break and fall.
//
// Every tree the hull touches gets a strike. What it does from then on is
// worked out here, once a frame, with one or two rods: the stem that stands
// (it sways, is pressed flat, or goes over with its roots) and, where it broke,
// the top with the crown on it. A rod moves exactly as two weights on a stick
// do, one at its end and one two thirds of the way along, so that is what each
// of them is. The poses go to the graphics card as rows of a small table; the
// placement shader finds the row by the number the tree was planted with
// (vegetation-cull-wgsl.js) and the tree's own shader reads it (tree-strike-wgsl.js).
import * as THREE from 'three';
import { laidFlat, beyondHull, wayOver } from '../landing-clearing.js';
import { plantSeed } from './cell-sampling.js';
import { HULL_PLANE, RAMP_HINGE, bodyDistance, hullDistance, rampDistance, wingEdge } from './ship-hull-shape.js';
import { TREE_LOD } from './tree-lod.js';
import { CAR_SHEARS, CAR_SILL, carExit, carMeets } from './car-hull-shape.js';

export const STRIKE_ROWS = 1024, STRIKE_TEXELS = 24;
export const STRIKE_SLOTS = 4096, STRIKE_PROBES = 12;
export const STAND = 0, BEND = 1, UPROOT = 2, SNAP = 3;
// what an instance of a struck tree carries in its last lane; part 1 is the top that broke off
export const strikeLane = (s, part) => -(1 + 2 * s.row + part);
// A row: 0 kind, height of the break, share of the leaves lost, radius of the stem;
// 1-2 the strip of ground it falls on (where it starts and how long it is, which way
// it runs and half its width), 3-6 sixteen heights along its two edges; 7 how the ground
// climbs at the foot, height, crown; then four texels a part, for this frame and the last.
const GROUND_STEPS = 8, POSE = 8;
// where along a rod it is held off the ground, and off the hull
const REST = [0, 0.34, 0.66, 0.94], TOUCH = [0.04, 0.2, 0.38, 0.56, 0.74, 0.93];
const SHIP_MASS = 140; // tonnes
const SAVED_PER_WORLD = 160, SAVED_IN_ALL = 480;
const WHIP = 17; // metres a second at which the middle of a crown can still be swung round with its stem
const LOOSE = 0.35; // the share of the ship's speed that broken wood leaves it with
const PERCUSSION = 0.58; // of a tapering stem with a crown on it; two thirds would be a plain stick
const BUMPER = 0.85; // metres up, where the car meets a stem
const CLEARED = 58; // metres round a pad in which the wind of a landing can fell a tree

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
const add = (a, b, k) => { a[0] += b[0] * k; a[1] += b[1] * k; a[2] += b[2] * k; return a; };
const set = (a, x, y, z) => { a[0] = x; a[1] = y; a[2] = z; return a; };
const scale = (a, k) => { a[0] *= k; a[1] *= k; a[2] *= k; return a; };
const norm = (a) => { const l = len(a) || 1; a[0] /= l; a[1] /= l; a[2] /= l; return a; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const level = (a, up) => add(a, up, -dot(a, up));

// the shortest turn from one direction to another, as a quaternion
function turnBetween(a, b, q = [0, 0, 0, 1]) {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0], w = 1 + dot(a, b);
  if (w < 1e-6) {
    const side = norm(cross(a, Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]));
    q[0] = side[0]; q[1] = side[1]; q[2] = side[2]; q[3] = 0;
    return q;
  }
  const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  q[0] = x * l; q[1] = y * l; q[2] = z * l; q[3] = w * l;
  return q;
}
function turned(q, v, o = [0, 0, 0]) {
  const x = q[1] * v[2] - q[2] * v[1] + q[3] * v[0], y = q[2] * v[0] - q[0] * v[2] + q[3] * v[1], z = q[0] * v[1] - q[1] * v[0] + q[3] * v[2];
  return set(o, v[0] + 2 * (q[1] * z - q[2] * y), v[1] + 2 * (q[2] * x - q[0] * z), v[2] + 2 * (q[0] * y - q[1] * x));
}
// b turned on by a, into b
function turnOn(a, b) {
  const x = a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], y = a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0];
  const z = a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], w = a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2];
  const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  b[0] = x * l; b[1] = y * l; b[2] = z * l; b[3] = w * l;
}
// Scratch: a wood full of moving trees leaves nothing for the garbage collector.
const X0 = [0, 0, 0], X1 = [0, 0, 0], AT = [0, 0, 0], OUT = [0, 0, 0], NEAR = [0, 0, 0], NOW = [0, 0, 0], TURN = [0, 0, 0, 1];
// where the hull pressed on the rod in this step: which way, and how far along it
const MET = Array.from({ length: 14 }, () => [0, 0, 0, 0]);
// from the ship's frame into the planet's
const outward = (m, n, o) => set(o, m[0] * n[0] + m[3] * n[1] + m[6] * n[2], m[1] * n[0] + m[4] * n[1] + m[7] * n[2], m[2] * n[0] + m[5] * n[1] + m[8] * n[2]);

// How fast a tree topples, and how long it takes: the closed form of a rod
// that stands on its end. The test holds the steps below against it.
export const toppleRate = (height, gravity) => Math.sqrt(gravity / (PERCUSSION * height));
export function toppleTime(height, gravity, lean, end = Math.PI / 2) {
  return Math.log(Math.tan(end / 4) / Math.tan(lean / 4)) / toppleRate(height, gravity);
}

/** Where the leaves of a kind begin, as a share of its height: as it was grown, if that is known. */
export const crownBase = ({ crown, name }) => (crown?.height > 0 ? Math.min(0.85, crown.base / crown.height) : name === 'palm' ? 0.82 : 0.34);

// tonnes: a tapering stem of green wood, and as much again by a third in limbs
export const treeMass = (height, radius) => 0.9 * Math.PI * radius * radius * height * 0.45 * 1.33;
// how far the crown reaches from the stem, `t` of the way up
function crownAt(tree, t) {
  const k = (t - (1 + tree.base) / 2) / ((1 - tree.base) * 0.54);
  return k * k >= 1 ? 0 : tree.crown * Math.sqrt(1 - k * k);
}
const stemAt = (tree, t) => tree.radius * (1 - 0.88 * t);

function makeRod(length, from, direction, foot) {
  const l = length * PERCUSSION;
  return {
    length, l, foot,            // foot: how far up its tree this rod begins
    p0: from.slice(), p1: add(from.slice(), direction, l), v0: [0, 0, 0], v1: [0, 0, 0],
    q: [0, 0, 0, 1], s: direction.slice(), origin: from.slice(),
    w0: 1 / 0.28, w1: 1 / 0.72, // the shares of the mass at either weight, inverted
    pinned: true, stand: true, rest: direction.slice(), omega: 2, zeta: 0.16, give: 1, most: 0.54, hinge: 0,
    lag: [0, 0, 0], lagV: [0, 0, 0], roll: 0, thrash: 0, settle: 0, rigid: 0, landed: false, still: 0, drag: 0.004,
  };
}

// Tonnes of wood and leaves come away from a blow with a few trees' distance to go, not a volley.
function calm(rod, blow) {
  const { v0, v1, pinned } = rod, most = 0.08 * blow + 6.5;
  for (let i = 0; i < 3; i++) AT[i] = pinned ? 0.72 * v1[i] : 0.28 * v0[i] + 0.72 * v1[i];
  const fast = len(AT);
  if (fast <= most) return;
  add(v1, AT, (most / fast - 1) * (pinned ? 1 / 0.72 : 1));
  if (!pinned) add(v0, AT, most / fast - 1);
}

// Trees that are nowhere, for a hull to go through before it meets a real one. The
// browser compiles all of this only as it is first run, tens of milliseconds at one
// blow; so one frame of it goes into each frame that has nothing else to do here,
// first at speed, then coming down on the jets.
const REHEARSAL = 150;
class Rehearsal {
  constructor() {
    const R = 6e6, up = new THREE.Vector3(0, 1, 0), planet = this.planet = { gravity: 9.8, surfaceRadius: () => R };
    const kinds = [[7, 0.05, 3], [21, 0.16, 6], [28, 0.3, 9], [36, 0.6, 14]].map(([height, trunkRadius, width]) => ({ name: 'none', height, trunkRadius, width }));
    const trees = Array.from({ length: 80 }, (_, k) => ({
      id: `${(k + 1).toString(16)}/0/0`, species: k % 4, root: new THREE.Vector3((k * 0.618 % 1 - 0.5) * 64, R, 24 - 1.9 * k), up, width: 1, height: 1, yaw: k, variation: k * 0.755 % 1,
    }));
    const field = { cells: [1], revision: 1, boxVersion: 0, job: null, nearby: (at, reach) => trees.filter((t) => t.root.distanceTo(at) < reach) };
    this.strikes = new TreeStrikes(false);
    this.strikes.setWorld('', planet); this.strikes.attach({ planet, density: 1, field, speciesForField: () => kinds });
    this.at = new THREE.Vector3(0, R + 11, 60); this.turn = new THREE.Quaternion(); this.frame = 0; this.hole = null;
  }

  step() {
    const k = this.frame++ - 60, { at, strikes } = this;
    if (k < 0) at.z -= 1.6;
    else {
      if (!k) { at.z -= 30; this.hole = strikes.clearAround(at.clone().setY(at.y - 11), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), { x: 0, z: 40 }); }
      at.y = this.planet.surfaceRadius() + 2.3 + 30 * Math.max(0, 1 - k / 60) ** 1.7;
      this.hole.blow = 1; this.hole.told = true;
    }
    strikes.sweep(at, this.turn, 1 / 30, true);
    return this.frame < REHEARSAL;
  }
}

export class TreeStrikes {
  constructor(rehearsed = true) {
    this.trial = rehearsed ? undefined : null;
    this.person = null;       // who must not have a tree on their head
    this.data = new Float32Array(STRIKE_ROWS * STRIKE_TEXELS * 4);
    this.texture = new THREE.DataTexture(this.data, STRIKE_TEXELS, STRIKE_ROWS, THREE.RGBAFormat, THREE.FloatType);
    this.texture.name = 'tree-strikes';
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    this.table = new Uint32Array(2 * STRIKE_SLOTS);
    this.tableRevision = 0;
    // which of its two poses a row was last given
    this.turn = { value: 0 };
    // where the hull is, for the trees' own shader
    this.hullAt = new THREE.Vector4(0, 0, 0, 0);
    this.hullTurn = new THREE.Vector4(0, 0, 0, 1);
    this.hullFrom = new THREE.Vector4();
    // and the car, that goes through a wood on its wheels
    this.carAt = new THREE.Vector4(0, 0, 0, 0);
    this.carTurn = new THREE.Vector4(0, 0, 0, 1);
    this.carFrom = new THREE.Vector4();
    this.saved = new Map();   // by world: what has come to rest there
    this.pads = [];           // where a ship stands that nobody saw come down
    this.told = 0;
    this.events = [];
    this.clear();
  }

  clear() {
    this.rows = new Array(STRIKE_ROWS).fill(null);
    this.bySeed = new Map();
    this.live = [];
    this.next = 0;
    this.table.fill(0);
    this.tableRevision++;
    this.near = [];
    this.nearAt = null;
    this.facing = [];
    this.leaning = [];        // what came to rest against the hull
    this.clearing = null;     // the hole a ship on its way down blows in the wood
    this.asks = [];           // whose strip of ground has yet to be looked at
    this.moored = null;       // and where that was
    this.hull = null;
    this.car = null;
    this.rests = [];          // what came to rest against the car
    this.carAt.w = 0;
    this.way = 0.07;
    this.beat = 0;
    this.events.length = 0;
    this.blows = [];          // which stems the car went into since the last sweep
    this.thicket = 0;         // how deep she is in a crown that lies, 0..1
    this.knock = 0;           // how hard a stem came down on her roof: whoever takes it sets it back
    this.report = { slow: 0, push: [0, 0, 0], shift: [0, 0, 0], held: false, broken: 0, brushed: 0, impulse: 0, at: null };
  }

  get count() { return this.bySeed.size; }

  // The hull from the origin a field of trees is drawn about. w: 0 there is none, 1 there is, and
  // more by the metres its ramp (`ramp`, the lip of it) lies out behind the hinge.
  hullRelative(origin) {
    const h = this.hullAt, { ramp } = this, out = h.w && ramp?.on && ramp.tipY < 1 ? Math.max(0, ramp.tipZ - RAMP_HINGE[1]) : 0;
    return this.hullFrom.set(h.x - origin.x, h.y - origin.y, h.z - origin.z, h.w + out);
  }

  carRelative(origin) {
    const c = this.carAt;
    return this.carFrom.set(c.x - origin.x, c.y - origin.y, c.z - origin.z, c.w);
  }

  setWorld(id, planet) {
    if (id === this.world) { this.planet = planet || this.planet; return; }
    this.keep();
    this.clear();
    this.world = id; this.planet = planet;
    this.gravity = planet?.gravity > 0 ? planet.gravity : 9.8;
    this.recall();
  }

  // the forest the trees are asked from (GpuFarFlora)
  attach(forest) { this.forest = forest; }

  // ---- who is near ----

  // The field's own trees within reach of a place, kept until it has moved on.
  // They are the same roots, heights and girths the placement shader draws.
  gather(at, reach = 52) {
    const { forest } = this, field = forest?.field;
    if (!field?.cells?.length || forest.planet !== this.planet) { this.near = []; this.nearAt = null; return; }
    const known = this.nearAt;
    if (known && known.revision === field.revision && known.boxes === field.boxVersion && known.density === forest.density
      && known.at.distanceToSquared(at) < 14 * 14) return;
    const species = forest.speciesForField(this.planet);
    this.near = field.nearby(at, reach, 1, forest.density).map((p) => this.describe(p, species[p.species])).filter(Boolean);
    this.nearAt = { at: at.clone(), revision: field.revision, boxes: field.boxVersion, density: forest.density };
  }

  // ---- the car ----

  // Once a frame before the sweep: where the car stands, in the frame of the
  // planet, or null. What the car runs into it finds out by itself, with what it
  // weighs (src/rover/timber.js), and tells `fell` or `shake`; what is thinner
  // than that, and its crowns, are met here.
  drive(position, quaternion = null) {
    const { forest } = this, field = forest?.field;
    if (!position || !this.planet) { this.car = null; this.carAt.w = 0; return; }
    const car = this.car ??= { at: position.clone(), turn: quaternion.clone(), from: position.clone(), m: new Float64Array(9), v: [0, 0, 0], speed: 0, near: [], about: null, sinks: false, ramp: false };
    car.from.copy(car.at);
    if (car.from.distanceToSquared(position) > 400) car.from.copy(position);
    car.at.copy(position); car.turn.copy(quaternion);
    this.carAt.set(position.x, position.y, position.z, 1);
    this.carTurn.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
    const known = car.about;
    if (!field?.cells?.length || forest.planet !== this.planet) { car.near = []; car.about = null; return; }
    if (known && known.revision === field.revision && known.boxes === field.boxVersion && known.density === forest.density && known.at.distanceToSquared(position) < 6 * 6) return;
    const species = forest.speciesForField(this.planet);
    car.near = field.nearby(position, 26, 1, forest.density).map((p) => this.describe(p, species[p.species])).filter(Boolean);
    car.about = { at: position.clone(), revision: field.revision, boxes: field.boxVersion, density: forest.density };
  }

  // The car went into a stem: `plant` as the field has it, `way` which way it was
  // driven, `speed` how fast. One that gives goes over by the roots if it was
  // shoved; a blow breaks it off below the bumper, and the crown comes down where
  // it stood. One that holds is shaken to its last twig. (In the next sweep.)
  fell(plant, way, speed) { this.blows.push({ plant, push: way.toArray(), speed, gives: true }); }
  shake(plant, way, speed, up = 0.9) { this.blows.push({ plant, push: way.toArray(), speed, up, gives: false }); }
  // Somebody went through the leaves of `tree` there, on his own.
  brushed(tree, at, velocity, size) {
    const speed = velocity.length();
    this.blows.push({ event: { kind: 'brush', at: at.toArray(), dir: velocity.toArray().map((v) => v / Math.max(speed, .1)), size, tree, weight: 0, velocity: velocity.toArray(), along: tree.up.slice(), length: 0, rod: null, strike: { driven: true, tree } } });
  }

  blow_({ plant, push, speed, up, gives, event }) {
    if (event) { this.events.push(event); return; }
    const tree = this.treeOf(plant), s = tree && (this.bySeed.get(tree.seed) || this.strike(tree));
    if (s?.kind === SNAP && gives) {
      // a stump that is in the way is pushed over
      this.wake(s);
      s.a.rest = norm(add(level(push.slice(), s.up), s.up, 0.12)); s.a.omega = 9; s.a.zeta = 0.6;
      this.emit('hit', s, 0.6, push, tree.radius, { v: scale(push.slice(), speed), speed });
      return;
    }
    if (!s || s.kind !== STAND) return;
    const pose = { v: scale(push.slice(), speed), speed };
    this.wake(s);
    s.hit = s.driven = true;
    if (!gives) {
      const stiff = 0.12 / Math.max(0.12, tree.radius);
      add(s.a.v1, push, Math.min(3.2, 0.5 * speed) * stiff); add(s.a.lagV, push, Math.min(9, 0.9 * speed)); s.a.thrash = 1;
      s.loss = Math.max(s.loss, Math.min(0.2, 0.012 * speed));
      this.emit('hit', s, up, push, tree.radius * clamp(speed / 10, 0.3, 1.2), pose);
      this.emit('shake', s, 0.7 * tree.height, push, clamp(speed / 8, 0.3, 1.8), null);
      return;
    }
    s.loss = Math.max(s.loss, 0.1 + 0.1 * tree.rand);
    this.emit('hit', s, 0.8, push, tree.radius * clamp(speed / 9, 0.4, 1.4), pose);
    if (tree.radius < 0.1) this.tread(s, push);
    else this.breakAt(s, 0.8, push, speed, Infinity, speed > CAR_SHEARS ? 'foot' : 'roots');
  }

  treeOf(plant) {
    const { forest } = this;
    if (forest?.planet !== this.planet) return null;
    return this.describe(plant, forest.speciesForField(this.planet)[plant.species]);
  }

  // A sapling goes down under the car, the way that goes.
  tread(s, way) {
    s.kind = BEND; s.a.zeta = 0.2;
    s.dir = norm(level(way.slice(), s.up));
    this.aim(s, scale(s.dir.slice(), -2), s.dir, s.tree.height * 1.12 + 2);
    this.stale = true;
  }

  // Thin stems at the bumper, and crowns that hang low enough to be driven through.
  brushPast(car) {
    const { m, at } = car;
    for (const tree of car.near) {
      const x = tree.root.x - at.x, y = tree.root.y - at.y, z = tree.root.z - at.z, side = 4.2 + tree.crown;
      const bx = m[0] * x + m[1] * y + m[2] * z, bz = m[6] * x + m[7] * y + m[8] * z;
      if (Math.abs(bx) > side || Math.abs(bz) > side + 1.2) continue;
      const known = this.bySeed.get(tree.seed);
      if (known && known.kind !== STAND) continue;
      const by = m[3] * x + m[4] * y + m[5] * z, [ux, uy, uz] = tree.up;
      const dx = m[0] * ux + m[1] * uy + m[2] * uz, dy = m[3] * ux + m[4] * uy + m[5] * uz, dz = m[6] * ux + m[7] * uy + m[8] * uz;
      if (tree.radius < 0.1 && carMeets(bx, by, bz, dx * tree.height, dy * tree.height, dz * tree.height, tree.radius)) {
        if (car.speed < 0.15) continue;
        const s = known || this.strike(tree), way = scale(car.v.slice(), 1 / Math.max(1e-3, car.speed));
        this.wake(s); s.hit = s.driven = true;
        this.tread(s, way);
        s.loss = Math.max(s.loss, 0.08 + 0.12 * tree.rand);
        if (tree.height > 1.6 && car.speed > 1.5) this.emit('hit', s, 0.6, way, tree.radius * clamp(car.speed / 9, 0.4, 1.4), car);
        continue;
      }
      if (car.speed < 0.8) continue;
      // the crown, at the height of the roof
      let deep = 0, where = 0;
      for (const up of [0.9, 1.6, 2.3]) {
        const c = up < tree.height ? crownAt(tree, up / tree.height) : 0;
        if (c <= 0) continue;
        const px = bx + dx * up, pz = bz + dz * up, out = Math.hypot(Math.max(0, Math.abs(px) - 1.3), Math.max(0, Math.abs(pz) - 3.1));
        if (c - out > deep) { deep = c - out; where = up; }
      }
      if (deep < 0.2) continue;
      if (!known && ++this.fresh > 4) continue;
      const s = known || this.strike(tree), out = norm(outward(m, set(AT, bx, 0, Math.min(-0.2, bz)), OUT));
      // (a twig in passing: the ship's own blow at this would shake the whole tree)
      this.brush(s, where, out, deep, car);
    }
  }

  // A crown that lies in the way is driven through: its limbs crack under the
  // wheels, the leaves fly, it stays pressed flat, and it holds her back meanwhile.
  plough(car, dt) {
    const { m, at } = car;
    this.thicket = 0;
    for (const tree of car.near) {
      const s = this.bySeed.get(tree.seed), rod = s && (s.b || s.a);
      if (!rod?.landed || s.kind === STAND || s.kind === BEND || dot(rod.s, s.up) > 0.6) continue;
      let deep = 0, where = 0;
      for (let f = 0.15; f < 1; f += 0.2) {
        const l = f * rod.length, wide = 0.8 * crownAt(tree, (rod.foot + l) / tree.height);
        if (wide < 0.3) continue;
        const x = tree.root.x + rod.p0[0] + rod.s[0] * l - at.x, y = tree.root.y + rod.p0[1] + rod.s[1] * l - at.y, z = tree.root.z + rod.p0[2] + rod.s[2] * l - at.z;
        if (Math.abs(m[3] * x + m[4] * y + m[5] * z) > 2.4) continue;
        const out = Math.hypot(Math.max(0, Math.abs(m[0] * x + m[1] * y + m[2] * z) - 1.45), Math.max(0, Math.abs(m[6] * x + m[7] * y + m[8] * z) - 3.2));
        if (wide - out > deep) { deep = wide - out; where = l; }
      }
      if (deep < 0.15) continue;
      this.thicket = Math.max(this.thicket, Math.min(1, deep / 1.4));
      const gone = car.speed * dt;
      if (gone < 1e-3) continue;
      // no more of it than she is wide
      const most = 1 + Math.min(1, 1.9 / tree.crown);
      if (rod.settle < most) rod.settle = Math.min(most, rod.settle + 0.34 * gone);
      s.loss = Math.max(s.loss, Math.min(0.5, s.loss + 0.05 * gone));
      this.wake(s);
      s.trod = (s.trod || 0) + gone;
      if (s.trod > 0.9) {
        s.trod = 0;
        this.emit('brush', s, rod.foot + where, scale(car.v.slice(), 1 / Math.max(1e-3, car.speed)), clamp(0.5 * deep + 0.07 * car.speed, 0.3, 1.6), car, rod);
      }
    }
  }

  describe(p, species) {
    if (!species) return null;
    const [cell, , lane] = p.id.split('/');
    return {
      seed: plantSeed(parseInt(cell, 16), Number(lane), 1) >>> 0, root: p.root, up: p.up.toArray(), species: p.species,
      height: species.height * p.height, radius: species.trunkRadius * p.width, crown: species.width * p.width * 0.5,
      base: crownBase(species), yaw: p.yaw, rand: p.variation,
      card: species.card, wide: p.width, leaf: species.leafColor, bark: species.barkColor, conifer: species.card === 'needle' || /pine|spruce|fir/.test(species.name),
    };
  }

  // ---- the hull ----

  // Once a frame, wherever the ship is and whatever flies it. `position` and
  // `quaternion` are the hull's in the frame of the planet; none: no ship here.
  // Returns what it ran into: `slow` the share of its speed that cost. One that
  // flies `free` can be stopped by a great trunk. That `held` it: `push` is the
  // velocity it gave the ship, and `shift` how far it kept it from going, both in
  // the frame of the planet.
  sweep(position, quaternion, dt, free = false) {
    const report = this.report;
    report.slow = report.impulse = 0; report.broken = report.brushed = 0; report.at = null; report.held = false; set(report.push, 0, 0, 0); set(report.shift, 0, 0, 0);
    this.events.length = 0;
    if (!(dt > 2e-4)) return report;
    if (!this.planet) { this.rehearse(); return report; }
    this.stage();
    for (const b of this.blows.splice(0)) this.blow_(b);
    const { car } = this;
    if (this.rests.length && (!car || !(car.at.distanceToSquared(this.restsAt) < 0.0025))) {
      for (const s of this.rests.splice(0)) if (this.rows[s.row] === s) this.wake(s);
    }
    if (this.leaning.length) {
      this.moored ??= position?.clone();
      if (!position || position.distanceToSquared(this.moored ??= position.clone()) > 0.04) {
        for (const s of this.leaning.splice(0)) if (this.rows[s.row] === s) { s.leans = false; if (s.a.home) { s.a.rest = s.a.home; s.a.home = null; } this.wake(s); }
        this.moored = null;
      }
    }
    const now = position ? { at: position.clone(), turn: quaternion.clone() } : null;
    let was = this.hull;
    if (was && now && was.at.distanceToSquared(now.at) > (12 + 900 * dt) ** 2) was = null;
    this.hull = now;
    this.hullAt.w = 0;
    if (now) {
      this.hullAt.set(position.x, position.y, position.z, 1);
      this.hullTurn.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
      this.gather(now.at);
    }
    if (this.clearing) this.blow(dt);
    const busy = now && this.near.length;
    const drives = car && car.near.length > 0 && (this.live.length > 0 || car.at.distanceToSquared(car.from) > 1e-6);
    if (!busy && !drives && !this.live.length && !this.asks.length) { this.rehearse(); return report; }
    const travel = was && busy ? was.at.distanceTo(now.at) : 0, rolled = drives ? car.from.distanceTo(car.at) : 0;
    const steps = clamp(Math.ceil(Math.max(travel / 2.4, rolled / 0.4, dt * 58)), 1, 12), h = dt / steps;
    this.beat ^= 1; this.fresh = 0;
    const pose = busy ? this.hullPose ??= { at: new THREE.Vector3(), turn: new THREE.Quaternion(), m: new Float64Array(9), v: [0, 0, 0], speed: 0, sinks: false, ramp: false, free: false } : null;
    this.way = Math.min(this.way + 0.24 * dt, 0.07);
    if (pose) {
      set(pose.v, 0, 0, 0);
      if (was) set(pose.v, (now.at.x - was.at.x) / dt, (now.at.y - was.at.y) / dt, (now.at.z - was.at.z) / dt);
      pose.speed = len(pose.v);
      pose.at.copy(now.at); pose.turn.copy(now.turn); pose.free = free;
      matrixOf(pose);
      // more down than along: what it meets is under it, not before it
      pose.sinks = -dot(pose.v, [pose.m[3], pose.m[4], pose.m[5]]) > 0.7 * pose.speed;
      // coming down to stand: the way out behind it has to be free as well
      pose.ramp = this.settlesAt(pose);
      this.muster(pose, travel);
    }
    if (drives) {
      set(car.v, (car.at.x - car.from.x) / dt, (car.at.y - car.from.y) / dt, (car.at.z - car.from.z) / dt);
      car.speed = len(car.v);
      matrixOf(car);
      this.brushPast(car);
      this.plough(car, dt);
    } else this.thicket = 0;
    for (const s of this.live) {
      s.byCar = drives && this.besideCar(s, car);
      s.onCar = false;
      // (a sapling held down by a car that stood there comes up when that goes on)
      if (s.atCar && !(car?.speed < 0.05)) { s.atCar = false; if (s.a.home) { s.a.rest = s.a.home; s.a.home = null; } }
      s.close = s.byCar || pose !== null && (this.reaches(s, s.a, pose, travel) || (s.b !== null && this.reaches(s, s.b, pose, travel)));
      if (s.close) { s.owed = 0; continue; }
      // Out of the hull's way there is no need for its small steps, and far
      // from it every other frame will do.
      s.owed += dt;
      const { root } = s.tree;
      if (now && dt < 0.03 && (s.row & 1) !== this.beat && (root.x - position.x) ** 2 + (root.y - position.y) ** 2 + (root.z - position.z) ** 2 > 48 * 48) continue;
      const parts = Math.ceil(s.owed * 29);
      for (let i = 0; i < parts; i++) this.step(s, s.owed / parts, null);
      s.owed = 0;
    }
    const stands = drives ? this.carNow ??= new THREE.Vector3() : null;
    if (stands) stands.copy(car.at);
    if (pose || drives) for (let i = 1; i <= steps; i++) {
      if (drives) car.at.lerpVectors(car.from, stands, i / steps);
      if (pose && was) {
        pose.at.lerpVectors(was.at, now.at, i / steps); pose.turn.slerpQuaternions(was.turn, now.turn, i / steps);
        if (report.held) shiftBy(pose.at, report.shift);
        matrixOf(pose);
      }
      if (pose) this.touch(pose);
      for (const s of this.live) if (s.close) this.step(s, h, pose);
    }
    if (stands) car.at.copy(stands);
    if (report.held) { shiftBy(now.at, report.shift); shiftBy(this.hullAt, report.shift); }
    this.finish();
    return report;
  }

  rehearse() {
    if (this.trial === null) return;
    this.trial ??= new Rehearsal();
    if (!this.trial.step()) this.trial = null;
  }

  // ---- the wind under a ship that comes down ----

  // Jets that blow a hole in the wood (landing-clearing.js). Whoever flies the
  // landing sets `blow` on what this returns, 0..1, and `told` with it, each
  // frame; it dies away when nobody does. `at`, `right` and `aft` are the pad in
  // the frame of the planet, `post` the place it is watched from.
  clearAround(at, right, aft, post = null) {
    return this.clearing = { at, right, aft, post, blow: 0, told: true, wind: 0, time: 0, idle: 0, gales: new Map(), revision: -1 };
  }

  blow(dt) {
    const c = this.clearing, { forest } = this, field = forest?.field;
    c.idle = c.told ? 0 : c.idle + dt; c.told = false;
    if (c.idle > 0) c.blow = 0;
    c.wind += clamp(c.blow - c.wind, -0.8 * dt, 1.1 * dt); c.time += dt;
    if (c.idle > 2) {
      this.clearing = null;
      for (const s of this.rows) if (s) s.gale = null;
      return;
    }
    if (!field?.cells?.length || forest.planet !== this.planet) return;
    if (c.revision !== field.revision || c.boxes !== field.boxVersion) {
      c.revision = field.revision; c.boxes = field.boxVersion;
      const species = forest.speciesForField(this.planet), { at, right, aft } = c, d = new THREE.Vector3();
      for (const p of field.nearby(at, CLEARED, 1, forest.density)) {
        const tree = this.describe(p, species[p.species]);
        if (!tree || c.gales.has(tree.seed)) continue;
        d.copy(tree.root).sub(at);
        const spot = { x: d.dot(right), z: d.dot(aft), crown: tree.crown, radius: tree.radius };
        if (!laidFlat(spot, c.post)) { c.gales.set(tree.seed, null); continue; }
        const [x, z] = wayOver(spot, c.post, tree.rand), off = clamp(beyondHull(spot.x, spot.z) / 16, -0.4, 1);
        c.gales.set(tree.seed, { tree, load: 0, worn: 0, warned: false, phase: tree.rand * 40,
          // the nearest go first, thick stems last
          strength: 2.1 - 0.75 * off - 0.3 * smooth(0.2, 0.8, tree.radius) + 0.5 * (tree.rand * 4.3 % 1 - 0.5),
          out: [right.x * x + aft.x * z, right.y * x + aft.y * z, right.z * x + aft.z * z] });
      }
    }
    if (!(c.wind > 0.02)) return;
    let fresh = 0;
    for (const [seed, gale] of c.gales) {
      if (!gale) continue;
      gale.load = c.wind * gale.strength;
      const known = this.bySeed.get(seed);
      if (!known && ++fresh > 2) continue;
      const s = known || this.strike(gale.tree);
      // (one that lay there already keeps lying)
      if (s.kind !== STAND) continue;
      s.gale = gale;
      this.wake(s);
      if (gale.load > 0.4 && !gale.warned) { gale.warned = true; s.loss = Math.max(s.loss, 0.12 + 0.12 * s.tree.rand); this.emit('shake', s, 0.7 * s.tree.height, gale.out, 0.8, null); }
    }
  }

  // What stands in that wind leans from it, further the harder it blows and back a
  // little in the lulls, until it goes; what falls is thrown down. Limbs stream.
  lean(s, rod, h) {
    const g = s.gale, { load, out } = g, stands = rod.stand && !rod.foot && s.kind !== SNAP;
    if (load < 0.01 || rod.landed || (rod.stand && !stands)) return;
    const t = this.clearing ? this.clearing.time : 0, gust = 0.82 + 0.2 * Math.sin(2.7 * t + g.phase) + 0.11 * Math.sin(6.3 * t + 2.3 * g.phase);
    let push = 8.5 * Math.min(1, load) * gust * (0.25 + 0.75 * Math.max(0, dot(rod.s, s.up)));
    if (stands) {
      g.worn += 0.3 * load * h;
      push = rod.omega * rod.omega * rod.l * Math.sin(rod.give) * load * gust * (1 + g.worn);
      if (s.tree.radius < 0.1 && load > 0.5) { s.kind = BEND; rod.zeta = 0.2; }
    }
    add(rod.v1, out, push * h);
    if (!rod.pinned) add(rod.v0, out, 0.6 * push * h);
    add(rod.lagV, out, 26 * Math.min(1.3, load) * gust * h);
    rod.thrash = Math.max(rod.thrash, 0.9 * Math.min(1, load) * gust);
  }

  // One of those in the hole goes low down or by the roots, also when the hull is
  // at its crown before the wind has done it: no tall stump is left beside the ship.
  blownOver(s) {
    const roll = s.tree.rand * 3.77 % 1;
    s.gale ??= this.clearing.gales.get(s.tree.seed);
    this.breakAt(s, roll < 0.5 && s.tree.radius < 0.5 ? Math.max(2.4, s.tree.height * (0.1 + 0.16 * roll)) : 0, s.gale.out, 0);
  }

  // Slow, level, and close over the ground.
  settlesAt(pose) {
    const { at, v } = pose, r = at.length(), d = this.ray ??= new THREE.Vector3();
    const sink = (v[0] * at.x + v[1] * at.y + v[2] * at.z) / r;
    if (pose.speed * pose.speed - sink * sink > 16 || sink > 0.5) return false;
    return r - this.planet.surfaceRadius(d.copy(at).divideScalar(r)) < 13;
  }

  // The trees the hull can reach in this frame.
  muster(pose, travel) {
    const { at, m } = pose, list = this.facing;
    list.length = 0;
    for (const tree of this.near) {
      const x = tree.root.x - at.x, y = tree.root.y - at.y, z = tree.root.z - at.z, side = 18.5 + tree.crown + 0.3 * tree.height;
      if (Math.abs(m[0] * x + m[1] * y + m[2] * z) > side || Math.abs(m[6] * x + m[7] * y + m[8] * z) > side + 4 + travel) continue;
      const known = this.bySeed.get(tree.seed);
      if (!known || known.kind === STAND) list.push(tree);
    }
  }

  reaches(s, rod, pose, travel) {
    const { at, m } = pose, { root } = s.tree, k = rod.length * 0.5, r = k + 1.5;
    const x = root.x + rod.p0[0] + rod.s[0] * k - at.x, y = root.y + rod.p0[1] + rod.s[1] * k - at.y, z = root.z + rod.p0[2] + rod.s[2] * k - at.z;
    return Math.abs(m[0] * x + m[1] * y + m[2] * z) < 18.5 + r && Math.abs(m[3] * x + m[4] * y + m[5] * z) < 5 + r && Math.abs(m[6] * x + m[7] * y + m[8] * z) < 21 + r + travel;
  }

  besideCar(s, car) {
    const { root } = s.tree;
    for (const rod of [s.a, s.b]) {
      if (!rod) continue;
      const k = clamp((car.at.x - root.x - rod.p0[0]) * rod.s[0] + (car.at.y - root.y - rod.p0[1]) * rod.s[1] + (car.at.z - root.z - rod.p0[2]) * rod.s[2], 0, rod.length);
      const x = root.x + rod.p0[0] + rod.s[0] * k - car.at.x, y = root.y + rod.p0[1] + rod.s[1] * k - car.at.y, z = root.z + rod.p0[2] + rod.s[2] * k - car.at.z;
      if (x * x + y * y + z * z < 7 * 7) return true;
    }
    return false;
  }

  // Which trees the hull has come up against since the last step.
  touch(pose) {
    const { at, m } = pose;
    for (const tree of this.facing) {
      const known = this.bySeed.get(tree.seed);
      if (known && known.kind !== STAND) continue;
      // the stem in the frame of the ship
      const x = tree.root.x - at.x, y = tree.root.y - at.y, z = tree.root.z - at.z;
      const bx = m[0] * x + m[1] * y + m[2] * z, by = m[3] * x + m[4] * y + m[5] * z, bz = m[6] * x + m[7] * y + m[8] * z;
      const [ux, uy, uz] = tree.up;
      const dx = m[0] * ux + m[1] * uy + m[2] * uz, dy = m[3] * ux + m[4] * uy + m[5] * uz, dz = m[6] * ux + m[7] * uy + m[8] * uz;
      let lo = 0.2, hi = tree.height;
      if (Math.abs(dy) > 0.15) {
        const a = (-2 - by) / dy, b = (4.6 - by) / dy;
        lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
      }
      if (lo >= hi) continue;
      const side = 18.4 + tree.crown;
      if ((Math.abs(bx + lo * dx) > side && Math.abs(bx + hi * dx) > side) || (Math.abs(bz + lo * dz) > 21 + tree.crown && Math.abs(bz + hi * dz) > 21 + tree.crown)) continue;
      let wood = 1e9, leaves = 1e9, atWood = 0, atLeaves = 0;
      const steep = Math.abs(dy) > 0.35, across = steep ? (HULL_PLANE - by) / dy : -1;
      for (let k = 0; k < 6; k++) {
        const up = lo + (hi - lo) * (k + 0.5) / 6, t = up / tree.height;
        let d = (steep ? bodyDistance : hullDistance)(bx + dx * up, by + dy * up, bz + dz * up, null);
        if (pose.ramp) d = Math.min(d, rampDistance(bx + dx * up, by + dy * up, bz + dz * up, null));
        const stem = d - stemAt(tree, t);
        if (stem < wood) { wood = stem; atWood = up; }
        const c = crownAt(tree, t);
        if (c > 0 && d - c < leaves) { leaves = d - c; atLeaves = up; }
      }
      if (across > 0.2 && across < tree.height) {
        const t = across / tree.height, d = Math.min(wingEdge(bx + dx * across, bz + dz * across, null), bodyDistance(bx + dx * across, HULL_PLANE, bz + dz * across, null));
        if (d - stemAt(tree, t) < wood) { wood = d - stemAt(tree, t); atWood = across; }
        const c = crownAt(tree, t);
        if (c > 0 && d - c < leaves) { leaves = d - c; atLeaves = across; }
      }
      if (wood > 0 && leaves > -0.22 * tree.crown) continue;
      const up = wood < 0 ? atWood : atLeaves, x1 = bx + dx * up, y1 = by + dy * up, z1 = bz + dz * up;
      let d = (steep ? bodyDistance : hullDistance)(x1, y1, z1, NEAR);
      if (up === across && wingEdge(x1, z1, null) < d) { d = wingEdge(x1, z1, NEAR); if (pose.sinks) set(NEAR, 0, -1, 0); }
      if (pose.ramp && rampDistance(x1, y1, z1, null) < d) rampDistance(x1, y1, z1, NEAR);
      // (what only has its leaves touched can wait for the next frame: each new one costs a look at the ground)
      if (!known && wood >= 0 && ++this.fresh > 4 && !this.quiet) continue;
      const s = known || this.strike(tree);
      s.close = true;
      outward(m, NEAR, OUT);
      if (wood < 0) this.hitStem(s, up, lo, OUT, pose);
      // Coming down through half a crown it leaves none of it standing.
      else if (pose.sinks && -leaves > 0.5 * tree.crown) { if (this.clearing?.gales.get(tree.seed)) this.blownOver(s); else this.breakAt(s, up, OUT, 4 + 0.3 * pose.speed, lo); }
      else this.brush(s, up, OUT, -leaves, pose);
    }
  }

  strike(tree) {
    const row = this.claim();
    const s = {
      row, tree, born: ++this.told, kind: STAND, broke: 0, loss: 0, depth: 0, reach: 0, live: false, close: false, age: 0, owed: 0,
      up: tree.up, a: makeRod(tree.height, [0, 0, 0], tree.up, 0), b: null, falls: null, ground: null, edge: -1, borne: 0, wedged: 0, carried: 0,
    };
    // Moore & Maguire's fit for how fast conifers sway, from how stout they are
    s.a.omega = 2 * Math.PI * clamp(0.0948 + 3.4422 * 200 * tree.radius / (tree.height * tree.height), 0.16, 1.4);
    s.a.give = tree.radius < 0.1 ? 0.75 : tree.radius < 0.3 ? 0.21 : 0.13;
    s.a.most = Math.cos(s.a.give);
    s.a.drag = 0.0028 + 0.0016 / Math.max(0.12, tree.radius);
    const bias = Math.sin(tree.rand * 911.7) * Math.PI;
    const side = norm(cross(tree.up, Math.abs(tree.up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), other = cross(tree.up, side);
    s.bias = add(add([0, 0, 0], side, Math.cos(bias)), other, Math.sin(bias));
    this.rows[row] = s;
    this.bySeed.set(tree.seed, s);
    this.aim(s, [0, 0, 0], s.bias, tree.height * 1.1);
    tree.climb ??= climbOf(s);
    this.stale = true;
    // as it stood until now, in both its poses
    this.write(s, 0); this.write(s, 1);
    this.wake(s);
    return s;
  }

  wake(s) { if (!s.live) { s.owed = 0; s.live = true; s.a.still = 0; if (s.b) s.b.still = 0; this.live.push(s); } }

  // A row for one more: an empty one, or that of the oldest tree that is
  // standing quietly again, or else of the oldest that lies.
  claim() {
    let best = -1, rank = 9;
    for (let i = 0; i < STRIKE_ROWS && rank > 0; i++) {
      const row = (this.next + i) % STRIKE_ROWS, old = this.rows[row], r = !old ? 0 : old.live ? 3 : old.kind === STAND ? 1 : 2;
      if (r < rank) { rank = r; best = row; }
    }
    this.next = (best + 1) % STRIKE_ROWS;
    const old = this.rows[best];
    if (old) { this.bySeed.delete(old.tree.seed); if (old.live) this.live.splice(this.live.indexOf(old), 1); this.rows[best] = null; this.stale = true; }
    return best;
  }

  // Leaves and twigs only: it is shoved, and swings for some seconds.
  brush(s, up, out, depth, pose) {
    const { tree, a } = s, more = depth - s.depth;
    if (more < 0.12) return;
    s.depth = depth;
    this.wake(s);
    const share = clamp(more / tree.crown, 0, 0.5), speed = Math.min(pose.speed, 40);
    const push = level(add(add([0, 0, 0], pose.v, 0.75 / Math.max(1, pose.speed)), out, 0.5), s.up);
    add(a.v1, push, speed * share * 0.17 * clamp(up / (0.6 * tree.height), 0.4, 1.2));
    if (pose.speed > 6 && s.loss < 0.34) {
      s.loss = Math.min(0.34, s.loss + share * 0.4);
      this.emit('brush', s, up, out, tree.crown * share, pose);
      this.report.brushed++;
    }
  }

  // The hull is up against the stem itself; `belly` is where its underside passes.
  hitStem(s, up, belly, out, pose) {
    const { tree } = s, closing = Math.max(0, dot(pose.v, out));
    if (!s.hit) {
      s.hit = true;
      // It loses way by the weight it has to carry along, out of a purse that
      // fills again slowly: one great stem is felt, a wood does not stop it.
      const share = Math.min(this.way, treeMass(tree.height, tree.radius) / SHIP_MASS * clamp(closing / Math.max(1, pose.speed), 0.2, 1));
      this.way -= share;
      this.report.slow += share;
      this.report.impulse += treeMass(tree.height, tree.radius) * closing;
      this.report.at ??= [tree.root.x + s.up[0] * up, tree.root.y + s.up[1] * up, tree.root.z + s.up[2] * up];
      s.loss = Math.max(s.loss, 0.1 + 0.1 * tree.rand);
      if (closing > 2.5) this.emit('hit', s, up, out, tree.radius * clamp(closing / 12, 0.4, 1.6), pose);
    }
    this.wake(s);
    if (tree.radius < 0.1) { s.kind = BEND; s.a.zeta = 0.2; return; }
    if (this.clearing?.gales.get(tree.seed)) { this.blownOver(s); return; }
    // It holds for now, and is shaken to its last twig; pushed on, it may yet give.
    if (closing < (tree.radius < 0.25 ? 6.5 : 26 * tree.radius)) {
      if (s.shaken !== true && closing > 1.5) { s.shaken = true; add(s.a.lagV, out, Math.min(9, 0.8 * closing)); s.a.thrash = 1; this.emit('shake', s, 0.7 * tree.height, out, clamp(closing / 9, 0.3, 2), null); }
      return;
    }
    this.breakAt(s, up, add(add([0, 0, 0], pose.v, 0.78 / Math.max(1e-3, pose.speed)), out, 0.62), closing + 0.3 * pose.speed, belly);
  }

  // Which way a stem glances off the bumper: to the side of the middle it stood on, the further out the more.
  // One that is leaned over rolls off to that side, and does not lie down square before her.
  glance(s, side, leaned) {
    const { car } = this, { root, rand } = s.tree, wild = rand * 5.77 % 1 - 0.5;
    if (!car) return 0.4 * wild;
    const off = side[0] * (root.x - car.at.x) + side[1] * (root.y - car.at.y) + side[2] * (root.z - car.at.z);
    if (leaned) return (Math.abs(off) > 0.15 ? Math.sign(off) : Math.sign(wild) || 1) * (0.3 + 0.16 * Math.min(1.4, Math.abs(off)) + 0.16 * Math.abs(wild));
    return clamp(0.26 * off, -0.4, 0.4) + 0.12 * wild;
  }

  // A stem gives way. `push` which way it is driven, `force` how fast, both of
  // the ship; `up` where along it. A blow snaps the wood where it lands: tonnes of
  // crown do not follow it. A slow shove, or one low down, works on the roots.
  // `how`: by the 'roots', or off at the 'foot', if that is settled already.
  breakAt(s, up, push, force, belly = Infinity, how = null) {
    const { tree, a } = s, roll = tree.rand * 7.31 % 1;
    const way = level(push.slice(), s.up);
    if (len(way) < 1e-3) add(way, s.bias, 1);
    norm(way);
    // no two are thrown quite the same way (those the jets fell keep out of the camera's)
    const side = cross(s.up, way), yaw = how ? this.glance(s, side, how === 'roots') : (tree.rand * 5.77 % 1 - 0.5) * (s.gale ? 0.2 : 0.8);
    const dir = norm(add(add([0, 0, 0], way, Math.cos(yaw)), side, Math.sin(yaw)));
    if (this.person) this.pass(s, dir);
    s.dir = dir;
    s.loss = Math.max(s.loss, 0.14 + 0.16 * tree.rand);
    this.report.broken++;
    const whip = force * a.l / Math.max(up, 1);
    // (a stem is no stiff lever: struck low, its crown does not go faster than what struck it)
    scale(a.v1, Math.min(1, (force + 3) / Math.max(1, len(a.v1))));
    if (how ? how === 'roots' : whip < WHIP && (up < Math.max(2.3, 0.11 * tree.height) || (roll < mix(0.45, 0.08, smooth(9, 38, force)) && tree.radius < 0.5 && up < 0.5 * tree.height))) {
      s.kind = UPROOT;
      a.stand = false; a.hinge = 0;
      const lean = add(add([0, 0, 0], dir, tree.radius * 0.64), s.up, 0.25 + tree.radius * 0.18);
      set(a.origin, ...lean); set(a.p0, ...lean);
      add(set(a.p1, ...lean), a.s, a.l);
      add(scale(a.v1, 0.6), dir, Math.min(1.5, 0.6 * force / tree.height) * a.l);
      calm(a, force);
      this.aim(s, scale(dir.slice(), -3), dir, tree.height * 1.12 + 3);
      this.emit('break', s, 0.4, push, tree.radius, null);
    } else {
      const at = how ? 0.26 + 0.12 * roll : clamp(Math.min(up * (0.84 + 0.2 * roll), belly + 0.5 * roll), 0.9, 0.74 * tree.height), length = tree.height - at;
      s.kind = SNAP; s.broke = at;
      const b = s.b = makeRod(length, scale(a.s.slice(), at), a.s, at);
      b.origin = scale(s.up.slice(), at);
      turnBetween(s.up, a.s, b.q);
      b.stand = false; b.rigid = 1; b.drag = a.drag * (1 + 2.2 * at / tree.height);
      // The end that was struck goes along with the ship, the crown stays behind.
      const kick = Math.min(18, 0.45 * force) * (force > 20 ? 1 : 0.55);
      add(add(add(b.v0, a.v1, 0.6), dir, kick), s.up, Math.min(5, 0.09 * force) * roll);
      add(add(b.v1, a.v1, 0.9), dir, Math.min(11, 0.17 * force));
      calm(b, force);
      b.pinned = force < 20;
      b.hinge = 0.7 + 0.45 * roll;
      b.spin = (tree.rand * 3.17 % 1 - 0.5) * Math.min(1.6, 0.06 * force);
      if (how) {
        // Off at the foot, it is a stick struck near its end: that end leaves as fast as the
        // bumper that met it, scooped up a little, while the crown has hardly heard of it.
        // So it turns over backwards, and the car goes on under it.
        const k = clamp((BUMPER - at) / b.l, 0.03, 0.4), w = (1 - k) * (1 - k) * b.w0 + k * k * b.w1;
        b.pinned = false;
        set(b.v0, 0, 0, 0); add(add(b.v0, dir, force * (1 - k) * b.w0 / w), s.up, 0.1 * force + 0.6);
        set(b.v1, 0, 0, 0); add(b.v1, dir, force * k * b.w1 / w);
      }
      // what is left standing is short and stiff, and springs back most of the way
      const stump = makeRod(at, [0, 0, 0], a.s, 0);
      turnBetween(s.up, a.s, stump.q); add(stump.v1, a.v1, stump.l / a.l);
      if (how) scale(stump.v1, 0);
      stump.omega = 2 * Math.PI * clamp(5 / at, 0.7, 2.6); stump.zeta = 0.17; stump.give = 0.1; stump.most = Math.cos(0.1); stump.rigid = 1;
      stump.rest = norm(add(s.up.slice(), dir, 0.03 + Math.min(0.24, 0.009 * force) * (0.4 + tree.rand)));
      add(stump.v1, dir, Math.min(5, 0.12 * force));
      s.a = stump;
      this.aim(s, scale(dir.slice(), -length * 0.5), dir, length * 1.6 + kick);
      this.emit('break', s, at, push, tree.radius, null);
    }
    this.lineUp(s);
    this.stale = true;
  }

  // Somebody stands there (`person`, in the frame of the planet): a tree that would
  // come down on them, crown and all, goes past on the side it was falling to anyway.
  pass(s, dir) {
    const { tree } = s, { root } = tree, p = this.person;
    const to = level([p.x - root.x, p.y - root.y, p.z - root.z], s.up), far = len(to), wide = 0.8 * tree.crown + 3;
    if (far > tree.height + wide + 3) return;
    const side = cross(s.up, dir), off = Math.atan2(dot(to, side), dot(to, dir));
    const clear = far > wide ? Math.asin(wide / far) : Math.PI / 2;
    if (Math.abs(off) >= clear) return;
    const turn = off - (off < 0 ? -clear : clear);
    norm(add(scale(dir, Math.cos(turn)), side, Math.sin(turn)));
  }

  // Which of its neighbours a tree will come down on, and how far over it is then.
  lineUp(s) {
    const { tree, dir } = s;
    s.falls = [];
    for (const other of s.driven && this.car ? this.car.near : this.near) {
      if (other.seed === tree.seed || this.bySeed.get(other.seed)?.kind) continue;
      const to = [other.root.x - tree.root.x, other.root.y - tree.root.y, other.root.z - tree.root.z];
      const along = dot(to, dir), aside = Math.abs(dot(to, cross(s.up, dir)));
      if (along < 1 || along > tree.height || aside > 1 + 0.4 * (tree.crown + other.crown)) continue;
      s.falls.push({ other, along, lean: Math.asin(clamp((along - other.crown * 0.5) / tree.height, 0.1, 1)) });
    }
    s.falls.sort((a, b) => a.lean - b.lean);
    s.falls.length = Math.min(4, s.falls.length);
  }

  // ---- the ground ----

  // The strip of ground a tree falls on: heights along the way it goes, above its
  // own root. Each costs a look at the terrain, so they are taken for one or two
  // trees a frame, and until its turn a tree has the slope at its foot.
  aim(s, from, dir, length) {
    const half = clamp(s.tree.crown + 1, 2.5, 7), side = cross(s.up, dir), g = s.ground ||= { h: new Float32Array(2 * GROUND_STEPS), slope: this.slopeAt(s) };
    g.from = from; g.dir = dir.slice(); g.side = side; g.length = length; g.half = half;
    const start = g.slope[0] + dot(g.slope[1], from), along = dot(g.slope[1], dir), across = dot(g.slope[1], side);
    for (let i = 0; i < 2 * GROUND_STEPS; i++) g.h[i] = start + along * length * (i % GROUND_STEPS) / (GROUND_STEPS - 1) + across * (i < GROUND_STEPS ? -half : half);
    g.top = Math.max(...g.h);
    s.fresh = true;
    if (s.kind === STAND) return;
    if (this.quiet) this.survey(s);
    else if (!s.asked) { s.asked = true; this.asks.push(s); }
  }

  // how high the ground is there, above the root of the tree
  heightAt(s, x, y, z) {
    const { root } = s.tree, d = (this.ray ??= new THREE.Vector3()).set(root.x + x, root.y + y, root.z + z), r = this.planet.surfaceRadius(d.normalize());
    return (d.x * r - root.x) * s.up[0] + (d.y * r - root.y) * s.up[1] + (d.z * r - root.z) * s.up[2];
  }

  slopeAt(s) {
    const { up, bias } = s, other = cross(up, bias), high = this.heightAt(s, 0, 0, 0);
    const a = (this.heightAt(s, 3 * bias[0], 3 * bias[1], 3 * bias[2]) - high) / 3, b = (this.heightAt(s, 3 * other[0], 3 * other[1], 3 * other[2]) - high) / 3;
    return [high, add(scale(bias.slice(), a), other, b)];
  }

  survey(s) {
    const { from, dir, side, length, half, h } = s.ground, under = (a, b) => this.heightAt(s, from[0] + dir[0] * a + side[0] * b, from[1] + dir[1] * a + side[1] * b, from[2] + dir[2] * a + side[2] * b);
    s.asked = false;
    // along its middle, and how it slopes across where the crown comes down
    const tilt = (under(0.7 * length, half) - under(0.7 * length, -half)) / 2;
    for (let i = 0; i < GROUND_STEPS; i++) {
      const high = under(length * i / (GROUND_STEPS - 1), 0);
      h[i] = high - tilt; h[i + GROUND_STEPS] = high + tilt;
    }
    s.ground.top = Math.max(...h);
    s.fresh = true;
  }

  groundUnder(s, x, y, z) {
    const g = s.ground, { dir, side, h } = g, px = x - g.from[0], py = y - g.from[1], pz = z - g.from[2];
    const a = clamp((px * dir[0] + py * dir[1] + pz * dir[2]) / g.length, 0, 1) * (GROUND_STEPS - 1);
    const b = clamp((px * side[0] + py * side[1] + pz * side[2]) / g.half * 0.5 + 0.5, 0, 1);
    const i = Math.min(GROUND_STEPS - 2, Math.floor(a)), f = a - i;
    return mix(mix(h[i], h[i + 1], f), mix(h[i + 8], h[i + 9], f), b);
  }

  // ---- one small step of time ----

  step(s, h, pose) {
    s.age += h;
    this.swing(s, s.a, h, pose);
    if ((s.kind === UPROOT || s.kind === BEND) && !s.aimed && dot(s.a.s, s.up) < 0.7) {
      // the hull may have turned it since it was struck: look again where it comes down
      s.aimed = true;
      const lie = norm(level(s.a.s.slice(), s.up));
      this.aim(s, scale(lie.slice(), -3), lie, s.tree.height * 1.12 + 3);
    }
    if (s.b) {
      const { a, b } = s;
      if (b.pinned) {
        // the hinge of torn wood goes with the stump
        b.p0 = add(a.p0.slice(), a.s, s.broke);
        const angle = Math.acos(clamp(dot(b.s, a.s), -1, 1));
        if (angle > b.hinge) { b.pinned = false; b.v0 = a.v1.slice(); this.emit('tear', s, s.broke, b.s, s.tree.radius * 0.6, null); }
        // which holds on the side it went over to: a top does not swing back over the stump
        else if (s.dir) add(b.v1, s.dir, 2 * this.gravity * Math.max(0, 0.2 - dot(b.s, s.dir)) * h);
      }
      this.swing(s, b, h, pose);
      if (!b.pinned && !s.aimed && (s.age > 0.3 || b.landed)) {
        // where it is going to come down
        const drop = dot(b.p0, s.up) - this.groundUnder(s, b.p0[0], b.p0[1], b.p0[2]), t = Math.sqrt(Math.max(0, 2 * drop / this.gravity));
        if (t < 0.5 || b.landed) {
          s.aimed = true;
          const lie = level(b.s.slice(), s.up), spot = add(b.p0.slice(), b.v0, t * 0.6);
          if (len(lie) > 0.2) this.aim(s, level(add(spot, norm(lie), -b.length * 0.35), s.up), lie, b.length * 1.7);
        }
      }
    }
  }

  // Moves one rod on by `h` seconds.
  swing(s, rod, h, pose) {
    const { p0, p1, v0, v1, rest, lag, lagV } = rod, { up, tree } = s, l = rod.l;
    const ox = v1[0], oy = v1[1], oz = v1[2], free = !rod.stand, fallen = free || s.kind === BEND;
    if (rod.stand) {
      const k = rod.omega * rod.omega * h, c = 1 / (1 + 2 * rod.zeta * rod.omega * h);
      for (let i = 0; i < 3; i++) v1[i] = (v1[i] + k * (rest[i] * l - p1[i] + p0[i])) * c;
    } else {
      add(v1, up, -this.gravity * h);
      let slow = 1 / (1 + rod.drag * len(v1) * h);
      // torn roots let go bit by bit
      if (s.kind === UPROOT && !rod.landed) slow /= 1 + 0.4 * h * (1 - smooth(0.004, 0.05, 1 - dot(rod.s, up)));
      scale(v1, slow);
      if (!rod.pinned) scale(add(v0, up, -this.gravity * h), 1 / (1 + 0.6 * rod.drag * len(v0) * h));
    }
    if (s.gale) this.lean(s, rod, h);
    // a crown full of limbs lets the tree down on springs
    const low = fallen && Math.min(dot(p0, up), dot(p1, up) + 0.75 * (dot(p1, up) - dot(p0, up))) < s.ground.top + 0.7 * tree.crown + 2 + len(v1) * h;
    if (low) { this.cushion(s, rod, 0.6, h); this.cushion(s, rod, 0.86, h); }
    set(X0, p0[0], p0[1], p0[2]); set(X1, p1[0] + v1[0] * h, p1[1] + v1[1] * h, p1[2] + v1[2] * h);
    if (!rod.pinned) add(X0, v0, h);
    let touched = false;
    this.pressed = 0;
    if (pose || low || s.byCar) for (let pass = 0; pass < 2; pass++) {
      this.hold(rod);
      if (pose) this.fend(s, rod, pose, h);
      if (s.byCar) this.fendCar(s, rod, this.car, h);
      if (low && this.lay(s, rod)) touched = true;
    }
    this.hold(rod);
    this.settleEnd(X1, p1, v1, h);
    if (rod.pinned) set(v0, 0, 0, 0); else this.settleEnd(X0, p0, v0, h);
    if (this.pressed) this.part(rod, s.onCar ? this.car : pose);
    // which way it points now, and how it has turned about itself
    norm(set(NOW, p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]));
    if (rod.stand) turnBetween(up, NOW, rod.q);
    else {
      turnOn(turnBetween(rod.s, NOW, TURN), rod.q);
      if (rod.spin) {
        const half = rod.spin * h * 0.5, k = Math.sin(half);
        TURN[0] = NOW[0] * k; TURN[1] = NOW[1] * k; TURN[2] = NOW[2] * k; TURN[3] = Math.cos(half);
        turnOn(TURN, rod.q);
        if (touched) rod.spin *= Math.exp(-2.6 * h);
      }
    }
    set(rod.s, NOW[0], NOW[1], NOW[2]);
    if (rod.stand) {
      this.yields(s, rod);
      // pressed aside by a ship that stands, it stays so until that is gone
      if ((s.leans && pose !== null && pose.speed < 0.02) || (s.onCar && this.car?.speed < 0.05)) {
        if (!rod.home) { rod.home = rod.rest; rod.rest = [0, 0, 0]; s.atCar = s.onCar; }
        set(rod.rest, NOW[0], NOW[1], NOW[2]);
      }
    }
    if (s.kind === UPROOT) rod.rigid = Math.min(1, rod.rigid + h * 4);
    const speed = len(v1);
    if (touched && !rod.landed && (free || dot(NOW, up) < 0.35)) {
      rod.landed = true;
      const drop = -(ox * up[0] + oy * up[1] + oz * up[2]);
      if (drop > 1.5) this.emit('land', s, rod.foot + l, NOW, treeMass(tree.height, tree.radius) * drop, null, rod);
      if (free && !rod.pinned) rod.spin = (rod.spin || 0) + (tree.rand * 9.1 % 1 - 0.5) * 2.4;
    }
    // (past 1 it has been driven over: plough)
    if (rod.landed && rod.settle < 1) rod.settle = Math.min(1, rod.settle + h * 2.6);
    // Limbs come after the stem that carries them: they bend back in the wind
    // of the fall, slap forward when it stops, and swing out.
    const beat = 2 * Math.PI * clamp(5 / (tree.crown + 3.4), 0.5, 1.25), slack = 1 / (1 + 0.42 * beat * h);
    let jx = (v1[0] - ox) / h, jy = (v1[1] - oy) / h, jz = (v1[2] - oz) / h;
    const hard = Math.sqrt(jx * jx + jy * jy + jz * jz), calm = hard > 90 ? 90 / hard : 1;
    jx *= calm; jy *= calm; jz *= calm;
    lagV[0] = (lagV[0] - h * (beat * beat * lag[0] + jx + 0.05 * speed * v1[0])) * slack;
    lagV[1] = (lagV[1] - h * (beat * beat * lag[1] + jy + 0.05 * speed * v1[1])) * slack;
    lagV[2] = (lagV[2] - h * (beat * beat * lag[2] + jz + 0.05 * speed * v1[2])) * slack;
    add(lag, lagV, h);
    const far = len(lag), most = 0.32 * tree.crown + 0.5, wag = len(lagV);
    if (far > most) { scale(lag, most / far); scale(lagV, 0.5); }
    rod.thrash += (Math.min(1, speed / 14 + wag / 9) - rod.thrash) * Math.min(1, h * 7);
    // wedged between the ground and a ship that stands, wood grinds to a halt
    if ((s.leans && pose !== null && pose.speed < 0.02) || (s.onCar && this.car?.speed < 0.05)) { s.wedged += h; if (s.wedged > 1.5) { scale(v1, 1 / (1 + 9 * h)); scale(v0, 1 / (1 + 9 * h)); } } else s.wedged = 0;
    const quiet = wag < 0.2 && (s.wedged > 5 || (speed < (free ? 0.12 : 0.24) && len(v0) < 0.12)) && (free || rod.landed || dot(NOW, rest) > 0.9999);
    rod.still = quiet ? rod.still + h : 0;
  }

  // Where an end of the rod has got to becomes how fast it moves.
  settleEnd(x, p, v, h) {
    set(v, (x[0] - p[0]) / h, (x[1] - p[1]) / h, (x[2] - p[2]) / h);
    const speed = len(v), cap = 60;
    if (speed > cap) scale(v, cap / speed);
    set(p, x[0], x[1], x[2]);
  }

  // The rod keeps its length.
  hold(rod) {
    const x = X1[0] - X0[0], y = X1[1] - X0[1], z = X1[2] - X0[2], far = Math.sqrt(x * x + y * y + z * z) || 1e-6, off = (far - rod.l) / far;
    const w = rod.pinned ? 0 : rod.w0 / (rod.w0 + rod.w1), k0 = off * w, k1 = off * (w - 1);
    X0[0] += x * k0; X0[1] += y * k0; X0[2] += z * k0;
    X1[0] += x * k1; X1[1] += y * k1; X1[2] += z * k1;
  }

  // moves the point `k` stick lengths along the rod by `d`, as a push there would
  shove(rod, k, d, amount) {
    if (rod.pinned) { add(X1, d, amount / Math.max(k, 0.12)); return; }
    const w = (1 - k) * (1 - k) * rod.w0 + k * k * rod.w1;
    add(X0, d, amount * (1 - k) * rod.w0 / w); add(X1, d, amount * k * rod.w1 / w);
  }

  // how far above the ground the wood of a rod comes to rest, `f` of the way along it: limbs hold a crown up
  propped(s, rod, f) {
    const t = (rod.foot + f * rod.length) / s.tree.height;
    return stemAt(s.tree, t) + 0.24 * crownAt(s.tree, Math.min(t, 0.97)) * (s.kind === BEND ? 0.35 : 1);
  }

  cushion(s, rod, f, h) {
    const deep = 0.42 * crownAt(s.tree, (rod.foot + f * rod.length) / s.tree.height);
    if (deep < 0.1) return;
    const k = f * rod.length / rod.l, { p0, p1 } = rod;
    const x = mix(p0[0], p1[0], k), y = mix(p0[1], p1[1], k), z = mix(p0[2], p1[2], k);
    const high = x * s.up[0] + y * s.up[1] + z * s.up[2];
    const clear = high - this.groundUnder(s, x, y, z) - this.propped(s, rod, f);
    if (clear > deep) return;
    const press = 1 - Math.max(0, clear) / deep;
    scale(add(rod.v1, s.up, this.gravity * 1.5 * press * h), 1 / (1 + 6.5 * press * h));
  }

  // Keeps a rod out of the ground, where it lies as the wood is thick, and lets it drag there.
  lay(s, rod) {
    const { p0, p1 } = rod, { up } = s;
    let touched = false;
    for (let i = rod.pinned ? 1 : 0; i < 4; i++) {
      const f = REST[i], k = f * rod.length / rod.l;
      const x = mix(X0[0], X1[0], k), y = mix(X0[1], X1[1], k), z = mix(X0[2], X1[2], k);
      const deep = this.groundUnder(s, x, y, z) + this.propped(s, rod, f) - (x * up[0] + y * up[1] + z * up[2]);
      if (deep <= 0) continue;
      // (the roots were never off it)
      if (i || rod.foot > 0) touched = true;
      this.shove(rod, k, up, deep);
      if (rod.pinned) continue;
      level(set(AT, x - mix(p0[0], p1[0], k), y - mix(p0[1], p1[1], k), z - mix(p0[2], p1[2], k)), up);
      const far = len(AT);
      if (far > 1e-6) this.shove(rod, k, AT, -Math.min(1, 0.75 * deep / far));
    }
    return touched;
  }

  // Keeps a rod out of the ship.
  fend(s, rod, pose, h) {
    const { m, at } = pose, { root } = s.tree, most = (1.15 * pose.speed + 6) * h, long = rod.length / rod.l;
    const x0 = X0[0] + root.x - at.x, y0 = X0[1] + root.y - at.y, z0 = X0[2] + root.z - at.z, x1 = X1[0] - X0[0], y1 = X1[1] - X0[1], z1 = X1[2] - X0[2];
    let X = m[0] * x0 + m[1] * y0 + m[2] * z0, Y = m[3] * x0 + m[4] * y0 + m[5] * z0, Z = m[6] * x0 + m[7] * y0 + m[8] * z0;
    const dx = m[0] * x1 + m[1] * y1 + m[2] * z1, dy = m[3] * x1 + m[4] * y1 + m[5] * z1, dz = m[6] * x1 + m[7] * y1 + m[8] * z1;
    // the wings and the nose are thin: a stem is also tried just where it goes through their plane
    const steep = Math.abs(dy) > 0.35 * rod.l, across = steep ? (HULL_PLANE - Y) / dy : -1;
    let met = false, held = NaN;
    for (let i = 0; i < 7; i++) {
      const k = i < 6 ? TOUCH[i] * long : across, f = k / long;
      if (f < 0.02 || f > 0.985) continue;
      const px = X + dx * k, py = Y + dy * k, pz = Z + dz * k;
      if (px * px + py * py + pz * pz > 26 * 26) continue;
      const t = (rod.foot + f * rod.length) / s.tree.height;
      let d = (steep ? bodyDistance : hullDistance)(px, py, pz, NEAR), wood = stemAt(s.tree, t) + 0.12 * crownAt(s.tree, t);
      if (i === 6) {
        const edge = wingEdge(px, pz, null, s.edge);
        if (edge < d) {
          d = wingEdge(px, pz, NEAR, s.edge);
          wood = stemAt(s.tree, t);
          if (d < wood) { s.edge = NEAR.edge; met = true; }
          // a wing that comes down on a tree takes its top along, as the belly does
          if (d < wood && pose.sinks && rod.pinned) { set(NEAR, 0, -1, 0); d = wood - (1 - f) * rod.length * Math.abs(dy) / rod.l - 0.4; }
        }
      }
      if (pose.ramp && rampDistance(px, py, pz, null) < d) d = rampDistance(px, py, pz, NEAR);
      const deep = wood - d;
      if (deep <= 0) continue;
      s.leans = true;
      // roots that are out already are dragged along
      if (i === 0 && s.kind === UPROOT && rod.pinned && dot(rod.s, s.up) < 0.5) rod.pinned = false;
      outward(m, NEAR, OUT);
      if (rod.pinned && dot(OUT, rod.s) < -0.55) {
        // Pressed from above it can only go aside, whichever way it already
        // leans, off the side of the hull if that is near, or else its own.
        // The top of a crown is soft: it gives before the stem whips away.
        const lean = (dot(X1, s.up) - dot(X0, s.up)) / rod.l, along = dot(rod.s, s.up), away = dot(OUT, s.up);
        set(AT, 0, 0, 0);
        add(add(add(add(add(AT, s.bias, 0.35), rod.s, 6), s.up, -6 * along), OUT, 1.6), s.up, -1.6 * away);
        if (s.gale) add(AT, s.gale.out, 5); // (the wind has decided that)
        norm(AT);
        const arm = Math.max(f, 0.35) * rod.length, c = clamp(lean - deep / arm, 0.02, 1), w = Math.sqrt(1 - c * c);
        for (let j = 0; j < 3; j++) AT[j] = X0[j] + (s.up[j] * c + AT[j] * w) * rod.l - X1[j];
        // (no faster than it is pressed, however many places that is at)
        const { p1 } = rod, far = Math.max(1e-6, len(AT)), gone = ((X1[0] - p1[0]) * AT[0] + (X1[1] - p1[1]) * AT[1] + (X1[2] - p1[2]) * AT[2]) / far;
        add(X1, AT, clamp((2.5 + 0.8 * pose.speed) * h * rod.l / arm - gone, 0, far) / far);
        this.pressed ||= 1; MET[0][3] = 0;
      } else {
        // (driven on too fast for its crown to follow, its roots let go of the ground, and torn wood of the stump)
        if (rod.pinned && !rod.stand && deep > (rod.foot > 0 ? 1.3 * pose.speed + 5 : 1.6 * WHIP) * h * k) rod.pinned = false;
        let own = deep;
        if (pose.free && s.kind === STAND && s.tree.radius > 0.24) {
          const back = this.bear(s, rod, deep, pose, h);
          if (back > 0) {
            // it is the ship that gives way
            X += (m[0] * AT[0] + m[1] * AT[1] + m[2] * AT[2]) * back; Y += (m[3] * AT[0] + m[4] * AT[1] + m[5] * AT[2]) * back; Z += (m[6] * AT[0] + m[7] * AT[1] + m[8] * AT[2]) * back;
            own -= back;
          }
        }
        this.shove(rod, k, OUT, Math.min(own, most));
        const c = MET[this.pressed < MET.length ? this.pressed++ : 0];
        c[0] = OUT[0]; c[1] = OUT[1]; c[2] = OUT[2]; c[3] = k;
        if (!rod.pinned) held = X + dx * 0.6;
      }
      s.pushed = f * rod.length + rod.foot;
    }
    if (!met) s.edge = -1;
    // What hangs over the nose or a wing does not ride along for good: it slides off the side it is on.
    if (held === held && pose.speed > 3) {
      s.carried += h;
      if (s.carried > 0.3) {
        norm(outward(m, set(AT, held < 0 ? -1 : 1, 0.3, 0.6), OUT));
        const go = Math.min(30 * h, 10 - (dot(rod.v0, OUT) + dot(rod.v1, OUT)) * 0.5 + dot(pose.v, OUT)) * h;
        if (go > 0) { add(X0, OUT, go); add(X1, OUT, go); }
      }
    }
  }

  // Keeps a rod out of the car: a stem still held by its roots goes down before the
  // bumper until the sills pass over it, what is loose is pushed ahead or slides
  // off over the roof.
  fendCar(s, rod, car, h) {
    // (what stands holds the car, not the car it: src/rover/chassis.js)
    if (!car || s.kind === STAND) return;
    const { m, at } = car, { root } = s.tree, long = rod.length / rod.l, most = (1.3 * car.speed + 5) * h;
    const x0 = X0[0] + root.x - at.x, y0 = X0[1] + root.y - at.y, z0 = X0[2] + root.z - at.z, x1 = X1[0] - X0[0], y1 = X1[1] - X0[1], z1 = X1[2] - X0[2];
    const x = m[0] * x0 + m[1] * y0 + m[2] * z0, y = m[3] * x0 + m[4] * y0 + m[5] * z0, z = m[6] * x0 + m[7] * y0 + m[8] * z0;
    const dx = m[0] * x1 + m[1] * y1 + m[2] * z1, dy = m[3] * x1 + m[4] * y1 + m[5] * z1, dz = m[6] * x1 + m[7] * y1 + m[8] * z1;
    const wood = 0.8 * stemAt(s.tree, rod.foot / s.tree.height), met = carMeets(x, y, z, dx * long, dy * long, dz * long, wood);
    if (!met) return;
    s.onCar = true;
    const flat = Math.hypot(dx, dz);
    // (one she leans over keeps its roots in the ground, and goes over the way it is going)
    const leaned = s.kind === UPROOT && s.driven && rod.pinned;
    if (rod.pinned && y < CAR_SILL && Math.abs(x) < 1.5 && Math.abs(z) < (leaned ? 2.9 : 3.4)) {
      // its foot is under the car already: it lies as low as the sill it comes out below
      const dir = s.dir || s.bias, gx = m[0] * dir[0] + m[1] * dir[1] + m[2] * dir[2], gz = m[6] * dir[0] + m[7] * dir[1] + m[8] * dir[2];
      let wx = flat > 0.2 * rod.l ? dx / flat : gx, wz = flat > 0.2 * rod.l ? dz / flat : gz;
      const w = Math.hypot(wx, wz) || 1; wx /= w; wz /= w;
      const off = Math.min(wx ? (Math.sign(wx) * 1.45 - x) / wx : 99, wz ? (Math.sign(wz) * 3.3 - z) / wz : 99);
      const rise = Math.max(0.04, Math.min(1.5, Math.atan2(CAR_SILL - 0.04 - y, Math.max(0.12, off)))), c = Math.cos(rise) * rod.l, u = Math.sin(rise) * rod.l;
      const tx = wx * c - dx, ty = u - dy, tz = wz * c - dz, far = Math.hypot(tx, ty, tz);
      if (far < 1e-5) return;
      // torn from the ground if it has to go faster than wood can
      if (s.kind === UPROOT && !leaned && far > 14 * h * rod.l && s.tree.radius > 0.12) { rod.pinned = false; return; }
      const go = Math.min(1, (0.9 * car.speed + 2.4) * h * 2.2 * rod.l / far);
      outward(m, set(AT, tx, ty, tz), OUT); add(X1, OUT, go);
      this.pressed ||= 1; MET[0][3] = 0;
      return;
    }
    const deep = carExit(met, car.m, car.v, Math.abs(dy) > 0.5 * rod.l, NEAR);
    outward(m, NEAR, OUT);
    const k = met.at * long;
    if (!leaned && rod.pinned && !rod.stand && deep > (rod.foot > 0 ? 1.3 * car.speed + 5 : 24) * h * k) rod.pinned = false;
    const goes = leaned ? dot(OUT, s.dir) : 0;
    if (goes > 0.4) {
      // no faster than she goes herself, or its crown would be flung over
      const { p1 } = rod, gone = k * ((X1[0] - p1[0]) * s.dir[0] + (X1[1] - p1[1]) * s.dir[1] + (X1[2] - p1[2]) * s.dir[2]);
      this.shove(rod, k, s.dir, clamp((1.05 * car.speed + 0.1) * h / goes - gone, 0, deep)); set(OUT, s.dir[0], s.dir[1], s.dir[2]);
    }
    else this.shove(rod, k, OUT, Math.min(deep, most));
    const c = MET[this.pressed < MET.length ? this.pressed++ : 0];
    c[0] = OUT[0]; c[1] = OUT[1]; c[2] = OUT[2]; c[3] = k;
    s.pushed = met.at * rod.length + rod.foot;
    // the stem comes down on her roof, once
    if (s.b === rod && !rod.pinned && !s.knocked && met.box[2] > 2 && deep > 1.2 * h) {
      s.knocked = true;
      this.knock = clamp(4 * s.tree.radius * Math.min(9, deep / h), 0.8, 4);
      this.emit('hit', s, s.pushed, OUT, s.tree.radius * 0.8, car, rod);
    }
    // and leaves its leaves there as it slides off
    if (s.b === rod && !rod.pinned && (s.scraped = (s.scraped || 0) + h) > 0.09) {
      s.scraped = 0;
      this.emit('brush', s, Math.min(0.8 * s.tree.height, s.pushed + 0.35 * rod.length), OUT, 0.9, car, rod);
    }
    // what lies across the bonnet slides off the side it is heavier on
    if (!rod.pinned && car.speed > 1.5) {
      s.carried += h;
      if (s.carried > 0.25) {
        const mid = x + dx * 0.6;
        norm(outward(m, set(AT, mid < 0 ? -1 : 1, 0.35, 0.7), OUT));
        const go = Math.min(16 * h, 5 - (dot(rod.v0, OUT) + dot(rod.v1, OUT)) * 0.5 + dot(car.v, OUT)) * h;
        if (go > 0) { add(X0, OUT, go); add(X1, OUT, go); }
      }
    }
  }

  // What it had to be moved out of the hull is no speed to fly off with: nothing
  // leaves the hull faster than the hull itself comes on there, and loose wood,
  // which slides along it and is crushed, a good deal slower.
  part(rod, pose) {
    const { v0, v1 } = rod;
    for (let i = 0; i < this.pressed; i++) {
      const c = MET[i], k = c[3], a = dot(v0, c), over = a + (dot(v1, c) - a) * k - Math.max(0, dot(pose.v, c)) * (rod.pinned ? 1 : LOOSE) - 0.5;
      if (over <= 0) continue;
      if (rod.pinned) { add(v1, c, -over / Math.max(k, 0.12)); continue; }
      const w = (1 - k) * (1 - k) * rod.w0 + k * k * rod.w1;
      add(v0, c, -over * (1 - k) * rod.w0 / w); add(v1, c, -over * k * rod.w1 / w);
    }
    if (!rod.stand) calm(rod, pose.speed);
  }

  // A thick stem holds against the ship while it stands: the thicker it is, the
  // more of the way they are into each other the ship has to give, and the harder
  // it is stopped, and thrown back a little. Pushed on for a second its roots
  // begin to go: nothing holds the ship for good. Returns the metres the ship
  // goes back, along AT.
  bear(s, rod, deep, pose, h) {
    const r = s.tree.radius, { report } = this, hold = clamp(1.5 - s.borne, 0, 1);
    // across the stem: it does not push along itself
    norm(add(set(AT, OUT[0], OUT[1], OUT[2]), rod.s, -dot(OUT, rod.s)));
    const back = deep * clamp(1.1 * r - 0.1, 0.1, 0.9) * hold;
    report.held = true;
    add(report.shift, AT, -back);
    pose.at.x -= AT[0] * back; pose.at.y -= AT[1] * back; pose.at.z -= AT[2] * back;
    if (s.bearing !== s.age) {
      s.bearing = s.age; s.borne += h;
      const closing = dot(pose.v, AT) + dot(report.push, AT) + 0.9;
      if (closing > 0) add(report.push, AT, -Math.min(closing, Math.min(170, 140 * r * r) * hold * h));
    }
    return back;
  }

  // Bent too far, thin wood keeps a bend and thick wood goes: a little too far
  // if the hull leans on it, much too far if it was only brushed.
  yields(s, rod) {
    const along = dot(rod.s, rod.rest);
    if (along >= rod.most) return;
    const over = Math.acos(clamp(along, -1, 1));
    if (s.kind === STAND && s.tree.radius >= 0.1) {
      if (!s.hit && s.gale?.load > 0.3) { this.blownOver(s); return; }
      if (!s.hit && over < 0.42) return;
      const roll = s.tree.rand * 3.77 % 1;
      const up = roll < 0.62 && s.tree.radius < 0.5 ? s.tree.height * (0.13 + 0.4 * roll) : 0, at = s.pushed ?? up, fast = len(rod.v1);
      if (fast > WHIP) this.breakAt(s, at, rod.s, fast * at / rod.l);
      else this.breakAt(s, Math.min(up, at * 0.8), rod.s, 0);
      return;
    }
    // some saplings spring back from anything, others lie where they were trodden
    const keep = s.kind === BEND ? (s.tree.rand * 6.13 % 1 < 0.42 ? 1 : 0.45) : 0.9;
    const t = (over - rod.give) / over * keep;
    norm(set(rod.rest, mix(rod.rest[0], rod.s[0], t), mix(rod.rest[1], rod.s[1], t), mix(rod.rest[2], rod.s[2], t)));
    if (keep === 1 && dot(rod.s, s.up) < 0.36) set(rod.rest, rod.s[0], rod.s[1], rod.s[2]);
    // a stump comes up again, askew at most
    if (s.kind === SNAP && dot(rod.rest, s.up) < 0.85) add(scale(norm(level(rod.rest, s.up)), 0.527), s.up, 0.85);
  }

  emit(kind, s, up, dir, size, pose, rod = s.a) {
    if (this.quiet) return;
    const r = s.tree.root, at = kind === 'land' ? rod.p1 : add(rod.p0.slice(), rod.s, up - rod.foot);
    this.events.push({ kind, at: [r.x + at[0], r.y + at[1], r.z + at[2]], dir: [dir[0], dir[1], dir[2]], size, tree: s.tree, weight: treeMass(s.tree.height, s.tree.radius),
      velocity: pose ? pose.v.slice() : rod.v1.slice(), along: rod.s.slice(), length: rod.length, rod, strike: s });
  }

  // ---- the end of a frame ----

  finish() {
    for (let n = this.asks.length > 5 ? 0 : 1; n < 2 && this.asks.length;) { const s = this.asks.shift(); if (this.rows[s.row] === s) { this.survey(s); n++; } }
    // what falls on its neighbours
    for (const s of this.live) {
      if (!s.falls?.length) continue;
      const rod = s.b || s.a, lean = Math.acos(clamp(dot(rod.s, s.up), -1, 1));
      while (s.falls.length && lean > s.falls[0].lean) {
        const { other, along } = s.falls.shift();
        const spin = len(rod.v1) / rod.l, n = this.bySeed.get(other.seed) || this.strike(other);
        if (n.kind) continue;
        this.wake(n);
        const blow = spin * along * clamp(s.tree.radius / Math.max(0.06, other.radius), 0.2, 1.6);
        add(n.a.v1, s.dir, Math.min(7, 0.4 * blow));
        n.loss = Math.max(n.loss, 0.06);
        this.emit('brush', n, other.height * 0.7, s.dir, other.crown * 0.3, null);
        if (blow > 5 && other.radius < s.tree.radius && other.rand * 8.3 % 1 < 0.16 && other.radius >= 0.1) this.breakAt(n, 0, s.dir, 0);
      }
    }
    const turn = this.turn.value = this.turn.value ? 0 : 1;
    let first = STRIKE_ROWS, last = -1, came = false;
    this.live = this.live.filter((s) => {
      const still = s.a.still > 0.5 && (!s.b || s.b.still > 0.5);
      // both poses of a tree at rest are the same: it is written once more after it has stopped
      const done = still && s.resting;
      s.resting = still;
      this.write(s, turn);
      first = Math.min(first, s.row); last = Math.max(last, s.row);
      if (done) { s.live = false; s.resting = false; came = came || s.kind !== STAND; if (s.onCar && this.car) { this.rests.push(s); (this.restsAt ??= new THREE.Vector3()).copy(this.car.at); } else if (s.leans) this.leaning.push(s); }
      return !done;
    });
    if (this.stale) this.index();
    if (last >= first) this.upload(first, last);
    if (came) this.unsaved = true;
  }

  upload(first, last) {
    this.texture.needsUpdate = true;
    this.texture.userData.uploadRegions = { version: this.texture.version, rects: [{ x: 0, y: first, width: STRIKE_TEXELS, height: last - first + 1 }] };
  }

  write(s, turn) {
    const d = this.data, o = s.row * STRIKE_TEXELS * 4, g = s.ground, { tree } = s;
    d[o] = s.kind; d[o + 1] = s.broke; d[o + 2] = s.loss; d[o + 3] = tree.radius;
    if (s.fresh) {
      s.fresh = false;
      d.set(g.from, o + 4); d[o + 7] = g.length; d.set(g.dir, o + 8); d[o + 11] = g.half; d.set(g.h, o + 12);
      d[o + 28] = tree.climb; d[o + 29] = tree.height; d[o + 30] = tree.crown; d[o + 31] = tree.rand;
    }
    this.writeRod(s, s.a, o + (POSE + 8 * turn) * 4);
    if (!s.b) return;
    this.writeRod(s, s.b, o + (POSE + 8 * turn + 4) * 4);
    const { p0, origin } = s.b, reach = Math.hypot(p0[0] - origin[0], p0[1] - origin[1], p0[2] - origin[2]);
    if (reach > s.reach) { s.reach = Math.ceil(reach / 8) * 8 + 8; this.stale = true; }
  }

  writeRod(s, rod, o) {
    const d = this.data, { q, p0, origin, lag } = rod, shift = turned(q, origin, AT);
    d[o] = q[0]; d[o + 1] = q[1]; d[o + 2] = q[2]; d[o + 3] = q[3];
    d[o + 4] = p0[0] - shift[0]; d[o + 5] = p0[1] - shift[1]; d[o + 6] = p0[2] - shift[2]; d[o + 7] = rod.settle;
    d[o + 8] = lag[0]; d[o + 9] = lag[1]; d[o + 10] = lag[2]; d[o + 11] = rod.thrash;
    d[o + 12] = rod.rigid; d[o + 13] = s.kind === BEND ? 1 : 0;
    d[o + 14] = s.kind === UPROOT ? clamp(Math.acos(clamp(dot(rod.s, s.up), -1, 1)) / 1.5708, 0, 1) : 0; d[o + 15] = rod.l;
  }

  // The table the placement shader looks trees up in, by their own number.
  index() {
    this.stale = false;
    const { table } = this;
    table.fill(0);
    for (const s of this.rows) {
      if (!s) continue;
      let slot = s.tree.seed & (STRIKE_SLOTS - 1), probe = 0;
      while (table[2 * slot + 1] && ++probe < STRIKE_PROBES) slot = (slot + 1) & (STRIKE_SLOTS - 1);
      if (table[2 * slot + 1]) continue;
      table[2 * slot] = s.tree.seed;
      table[2 * slot + 1] = (s.row + 1) | (s.kind === SNAP ? 1 << 11 : 0) | Math.min(65535, s.reach) << 16;
    }
    this.tableRevision++;
  }

  // ---- a ship that stands where nobody saw it land ----

  stand(position, quaternion) { this.pads.push({ position: position.clone(), quaternion: quaternion.clone() }); }

  // It came down there all the same: do it now, without anybody looking.
  stage() {
    if (!this.pads.length || !this.forest?.field?.cells?.length || this.forest.planet !== this.planet || this.forest.field.job) return;
    const pads = this.pads.splice(0), { hull } = this;
    this.quiet = true;
    for (const { position, quaternion } of pads) {
      this.gather(position);
      if (!this.near.length) continue;
      const up = position.clone().normalize(), pose = { at: new THREE.Vector3(), turn: quaternion, m: new Float64Array(9), v: [-3 * up.x, -3 * up.y, -3 * up.z], speed: 3 };
      const tall = this.near.reduce((h, t) => Math.max(h, t.height), 0) + 3;
      for (let high = tall; high >= 0; high -= 3 / 30) {
        pose.at.copy(position).addScaledVector(up, high);
        matrixOf(pose);
        this.muster(pose, 0);
        this.touch(pose);
        for (const s of this.live) this.step(s, 1 / 30, pose);
      }
      for (let i = 0; i < 240; i++) for (const s of this.live) this.step(s, 1 / 30, pose);
    }
    for (const s of this.live) { s.a.still = 1; if (s.b) s.b.still = 1; for (const r of [s.a, s.b]) if (r) { r.lag.fill(0); r.thrash = 0; } this.write(s, 0); }
    this.quiet = false;
    this.nearAt = null;
    this.hull = hull;
    if (this.live.length) this.upload(0, STRIKE_ROWS - 1);
  }

  // ---- for those who ask ----

  // What became of the tree the field calls `id`: null if it still stands.
  poseOf(id) {
    if (!this.bySeed.size) return null;
    const [cell, , lane] = id.split('/'), s = this.bySeed.get(plantSeed(parseInt(cell, 16), Number(lane), 1) >>> 0);
    return s && s.kind !== STAND ? s : null;
  }

  // The stems lying within reach of a walker's foot, base to tip.
  logsNear(foot) {
    const logs = [];
    for (const s of this.rows) {
      if (!s || (s.kind !== UPROOT && s.kind !== SNAP)) continue;
      const rod = s.b || s.a, r = s.tree.root, x = r.x + rod.p0[0], y = r.y + rod.p0[1], z = r.z + rod.p0[2];
      if ((x - foot.x) ** 2 + (y - foot.y) ** 2 + (z - foot.z) ** 2 > (rod.length + 3) ** 2 || dot(rod.s, s.up) > 0.75) continue;
      logs.push({ kind: s.kind, length: rod.length, down: rod.landed ? Math.max(Math.min(1, rod.settle), rod.still > 0.5 ? 1 : 0) : 0, crown: s.tree.crown, base: s.tree.base * s.tree.height, radius: stemAt(s.tree, rod.foot / s.tree.height), basePos: new THREE.Vector3(x, y, z),
        tipPos: new THREE.Vector3(x + rod.s[0] * rod.length, y + rod.s[1] * rod.length, z + rod.s[2] * rod.length) });
    }
    return logs;
  }

  // ---- keeping it ----

  keep() {
    this.unsaved = false;
    if (this.world == null) return;
    const list = this.rows.filter((s) => s && s.kind !== STAND).sort((a, b) => a.born - b.born).slice(-SAVED_PER_WORLD).map(pack);
    this.saved.delete(this.world);
    if (list.length) this.saved.set(this.world, list);
    // the worlds left longest ago grow over first
    let all = 0;
    for (const [id, trees] of [...this.saved].reverse()) { all += trees.length; if (all > SAVED_IN_ALL) this.saved.delete(id); }
  }

  serialize() { this.keep(); return Object.fromEntries(this.saved); }

  load(worlds) {
    this.saved.clear();
    for (const [id, list] of Object.entries(worlds || {})) if (Array.isArray(list)) this.saved.set(id, list.filter((e) => Array.isArray(e) && e.length > 20).slice(-SAVED_PER_WORLD));
    if (this.world != null && this.saved.has(this.world)) { this.clear(); this.recall(); }
  }

  // What was kept of this world, back where it lay.
  recall() {
    const list = this.world != null && this.saved.get(this.world);
    if (!list) return;
    for (const e of list) this.restore(e);
    this.index();
    this.upload(0, STRIKE_ROWS - 1);
  }

  restore(e) {
    const [seed, species, x, y, z, yaw, height, radius, crown, base, rand, climb, kind, broke, loss, ...rest] = e;
    if (![x, y, z, height, radius].every(Number.isFinite) || !this.planet?.surfaceRadius) return;
    const root = new THREE.Vector3(x, y, z), up = root.clone().normalize().toArray();
    const s = this.strike({ seed, species, root, up, yaw, height, radius, crown, base, rand, climb });
    s.kind = kind; s.broke = broke; s.loss = loss; s.hit = true;
    s.a = unpackRod(rest.slice(0, 12), kind === SNAP ? broke : height, 0, s);
    s.b = kind === SNAP ? unpackRod(rest.slice(12, 24), height - broke, broke, s) : null;
    const rod = s.b || s.a, dir = level(rod.s.slice(), up);
    if (len(dir) > 0.05) { this.aim(s, level(add(rod.p0.slice(), norm(dir), -0.2 * rod.length), up), dir, rod.length * 1.4); this.survey(s); }
    s.a.still = 1; if (s.b) s.b.still = 1;
    this.write(s, 0); this.write(s, 1);
    // one that had not come down yet when it was last seen does so now
    if (kind === BEND || rod.settle >= 1) { s.live = false; this.live.pop(); }
  }
}

const round = (v, k = 1000) => Math.round(v * k) / k;
const packRod = (r) => [...r.p0, ...r.s].map((v) => round(v)).concat(r.q.map((v) => round(v, 1e4)), round(r.settle, 10), round(r.rigid, 10));
function pack(s) {
  const t = s.tree;
  return [t.seed, t.species, round(t.root.x), round(t.root.y), round(t.root.z), round(t.yaw), round(t.height), round(t.radius), round(t.crown), round(t.base), round(t.rand, 1e5), t.climb,
    s.kind, round(s.broke), round(s.loss), ...packRod(s.a), ...(s.b ? packRod(s.b) : [])];
}
function unpackRod(v, length, foot, s) {
  const rod = makeRod(length, v.slice(0, 3), norm(v.slice(3, 6)), foot);
  rod.q = v.slice(6, 10); rod.settle = v[10]; rod.rigid = v[11]; rod.rest = rod.s.slice(); rod.landed = rod.settle > 0;
  rod.origin = foot ? add([0, 0, 0], s.up, foot) : s.kind === UPROOT ? rod.p0.slice() : [0, 0, 0];
  rod.stand = s.kind === BEND || (s.kind === SNAP && !foot);
  rod.pinned = rod.stand || s.kind === UPROOT;
  return rod;
}

// How the ground climbs along a tree's own two axes, packed as the placement
// shader does it (vegetation-cull-wgsl.js).
function climbOf(s) {
  const slope = s.ground.slope[1], up = s.up, k = Math.abs(up[1]) > 0.93 ? [1, 0, 0] : [0, 1, 0];
  const tangent = norm(cross(k, up)), other = cross(tangent, up), c = Math.cos(s.tree.yaw || 0), w = Math.sin(s.tree.yaw || 0);
  const axis = add(scale(tangent.slice(), c), other, w), most = TREE_LOD.climb;
  const [x, z] = [axis, cross(axis, up)].map((a) => Math.round((clamp(dot(slope, a), -most, most) / (2 * most) + 0.5) * 2046));
  return 4096 + x * 2048 + z;
}

const shiftBy = (v, d) => { v.x += d[0]; v.y += d[1]; v.z += d[2]; };

// the ship's axes in the frame of the planet, a row each
function matrixOf(pose) {
  const { x, y, z, w } = pose.turn, m = pose.m;
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w);
  m[3] = 2 * (x * y - z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + x * w);
  m[6] = 2 * (x * z + y * w); m[7] = 2 * (y * z - x * w); m[8] = 1 - 2 * (x * x + y * y);
}
