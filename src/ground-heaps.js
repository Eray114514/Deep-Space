// What the ground does about a stone that lies in it. Sand, soil and snow are
// piled against its foot, higher in one place than in the next; what wind or
// flood drives past digs a hollow on one side of it, throws a low rim up beyond
// that, and lets a tail fall behind. The tiles of the ground have a vertex every
// few metres and hold none of it, so a stone stood on them like a thing put down
// on a floor.
//
// Each stone near the walker gets a patch of ground of its own, laid over the
// tile as it is drawn: a small grid, and how high the ground stands at a point of
// it goes by how far that is from the stone, whatever outline the stone has. It
// carries the attributes of the tile and is drawn as one, so its colour and its
// grain are those of the ground beside it. The stone has to know how far up it
// the ground now comes: that goes by a small table (ground-feet.js). Where stones
// lie close the ground about one runs into the ground about the next, and is the
// same for both.
import * as THREE from 'three';
import { directionToCubeFaceUV } from './quadtree.js';
import { mixBits } from './vegetation/cell-grid.js';
import { unpackGround } from './rock-lanes.js';
import { beachAt } from './shingle-bed.js';
import { snowThere } from './rock-paint.js';
import { barHeaps, feet, footSlot, heightWord, turfHeaps, TURF_BOXES, TURF_SIDE, FOOT_LONG, FOOT_ROWS, FOOT_SLOTS, FOOT_TRIES, FOOT_WIDE, HEAP_GONE, HEAP_REACH, SNOW_GRAIN } from './ground-feet.js';
export { GRAIN } from './ground-feet.js';

const LEAST = 0.22;                    // metres, the longest side of the smallest stone that has one
const SMALL = 0.13, SMALL_REACH = 12;  // and of the smallest in snow, that near to the eye
const POINTS = 3400;                   // in the grid of one, with those that are not used
const DEEP = 0.16;                     // metres it goes on into the stone
const WIDE = 0.09;                     // metres off the stone are counted in these
const SUNK = -0.006;                   // where it ends, under the ground
const BUILD_MS = 0.9;

// It is a low skirt, a tenth to a fifth as high as what shows of the stone and
// about half as wide as that is. `high`: against the usual; `wide`: in halves of the
// stone; `fill`: how far up it closes the gap under a stone that hangs over its foot,
// and `steep` how it comes down from there; `upwind` and `lee`: how much more there
// is on those sides; `dug`: the hollow on the one side or the other; `tail`: what
// lies behind; `round`: the share of its height that it has all the way about;
// `lump`: how uneven; `coarse`: the share of small stones that has
// gathered there; `earth`: it is bare earth and not stones; `bed`: the stones of the
// bar go on over it (shingle-bed.js); `drifts`: it is blown in under a stone that
// hangs over its foot as far as it fills that at all; `laps`: how far it covers a flat
// rim, against the usual; `sinks`: how much of a patch of broken stone it fills; `cap`: the most there is, in parts of what shows of the stone; `grain`: metres that what is heaped there
// stands up against the stone.
const KINDS = {
  sand: { high: 1, wide: 1, fill: 0.24, steep: 0.55, upwind: -0.2, lee: 0.25, dug: [0.4, 0], tail: 0.8, round: 0.2, lump: 0.3, coarse: 0.7, grain: 0.008 },
  dune: { high: 1.1, wide: 1.1, fill: 0.24, steep: 0.55, upwind: -0.2, lee: 0.3, dug: [0.5, 0], tail: 1, round: 0.25, lump: 0.25, coarse: 0, grain: 0.006 },
  bar: { cap: 9, high: 1, wide: 0.7, fill: 0.24, steep: 0.6, upwind: -0.25, lee: 0.3, dug: [0.4, 0], tail: 0.8, round: 0.2, lump: 0.36, bed: true, grain: 0.012 },
  soil: { cap: 0.26, high: 0.6, wide: 0.75, fill: 0.24, steep: 0.65, upwind: 0, lee: 0, dug: [0, 0], tail: 0, round: 0.3, lump: 0.42, coarse: 0.6, earth: true, grain: 0.006 },
  dry: { high: 1, wide: 0.9, fill: 0.24, steep: 0.6, upwind: -0.1, lee: 0.2, dug: [0.2, 0], tail: 0.5, round: 0.2, lump: 0.45, coarse: 0.7, earth: true, grain: 0.008 },
  stony: { high: 0.9, wide: 0.8, fill: 0.24, steep: 0.65, upwind: 0, lee: 0, dug: [0, 0], tail: 0, round: 0.2, lump: 0.5, coarse: 0, grain: 0.01 },
  snow: { cap: 0.42, drifts: true, high: 1.1, wide: 1.2, fill: 0.24, steep: 0.7, upwind: 0.7, lee: -0.45, dug: [0, 0.9], tail: 0, round: 0.55, lump: 0.14, coarse: 0, grain: SNOW_GRAIN, sinks: 0.6 },
  dust: { cap: 0.2, laps: 0.5, high: 0.45, wide: 0.9, fill: 0.05, steep: 0.42, upwind: 0, lee: 0, dug: [0, 0], tail: 0, round: 0.6, lump: 0.4, coarse: 0.45, grain: 0.006 },
};
const KIND_OF = { grass: 'soil', forest: 'soil', slime: 'soil', weird: 'soil', dryland: 'dry', rock: 'stony', ember: 'stony', ash: 'dust', regolith: 'dust',
  shore: 'sand', sand: 'dune', snow: 'snow', ice: 'snow' };

/** How near the eye has to be for the ground to do something about a stone: nothing for one that is too small. */
export function heapReach({ asset, scale }, biome) {
  const long = asset.longest * scale, snowy = KINDS[KIND_OF[biome]]?.drifts;
  // (snow lies in between the stones of a patch as well, and about those that are hardly a hand long)
  if (asset.flat) return snowy && !asset.wood ? HEAP_REACH : 0;
  return long >= LEAST ? HEAP_REACH : snowy && long > SMALL ? SMALL_REACH : 0;
}

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const unit = (seed, k) => (mixBits((seed + Math.imul(k, 0x9e3779b9)) >>> 0) >>> 8) / 16777216;
// A sheet of chance numbers, and smooth ground over it.
const SHEET = Float32Array.from({ length: 4096 }, (_, i) => (mixBits(Math.imul(i + 1, 0x27d4eb2f) >>> 0) >>> 8) / 16777216);
function noise(seed, x, z) {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v), p = i + (seed & 1023), q = (j + (seed >>> 10 & 1023)) << 6;
  const a = SHEET[(q & 4032) | (p & 63)], b = SHEET[(q & 4032) | (p + 1 & 63)], c = SHEET[(q + 64 & 4032) | (p & 63)], d = SHEET[(q + 64 & 4032) | (p + 1 & 63)];
  return a + (b - a) * s + (c - a) * t + (a - b - c + d) * s * t;
}

// What was scanned with the ground round it is let go under towards where the scan
// ends, raggedly: how far, at a point of it. As its shader does it (rock-wgsl.js).
const part = (x) => x - Math.floor(x);
const chanceAt = (i, j, k) => { const x = part(i * 0.1031), y = part(j * 0.1030), z = part(k * 0.0973), d = x * (y + 33.33) + y * (x + 33.33) + z * (z + 33.33); return part((x + y + 2 * d) * (z + d)); };
function chance3(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), s = x - i, t = y - j, r = z - k, u = s * s * (3 - 2 * s), v = t * t * (3 - 2 * t), w = r * r * (3 - 2 * r), mix = (a, b, f) => a + (b - a) * f;
  const level = (q) => mix(mix(chanceAt(i, j, q), chanceAt(i + 1, j, q), u), mix(chanceAt(i, j + 1, q), chanceAt(i + 1, j + 1, q), u), v); return mix(level(k), level(k + 1), w);
}
export function sunkRim({ asset, quaternion, tall }) {
  const { role, flat, about: { size: [wide, high, deep] } } = asset; if (role !== 'scatter' && role !== 'snow') return null;
  const own = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion), turned = 9 * own.x + 5 * own.z, [from, ragged, most] = flat ? [0.3, 0.9, 1.1] : [0.62, 0.3, 0.45];
  return (x, z) => { const out = Math.hypot(2 * x / wide, 2 * z / deep) + 0.5 * ragged; return out < from ? 0 : smooth(from, 1, out - ragged + ragged * chance3(x * 2.1, z * 2.1, turned)) * most * high * tall; };
}

// What the wind packs against the stone itself is a hand high in one place and not
// there at all in the next, the most where the wind does not come by: how much of
// that, by how high the ground is to stand there. As its shader has it (rock-wgsl.js).
function packedAt({ rock, foot, u, v, wind: [wa, wb] }) {
  const e = _m.compose(_p.copy(rock.root).sub(foot), rock.quaternion, _q.set(1, 1, 1)).elements, { up } = rock, row = (w) => [0, 4, 8, 12].map((c) => w.x * e[c] + w.y * e[c + 1] + w.z * e[c + 2]);
  const [a0, a1, a2, a3] = row(u), [b0, b1, b2, b3] = row(v), [y0, y1, y2, y3] = row(up), wx = a0 * wa + b0 * wb, wz = a2 * wa + b2 * wb;
  return (a, b, h) => {
    const p = a - a3, q = b - b3, r = h - y3, x = a0 * p + b0 * q + y0 * r, z = a2 * p + b2 * q + y2 * r, lee = (x * wx + z * wz) / Math.max(Math.hypot(x, z) * Math.hypot(wx, wz), 1e-3);
    return smooth(0.52 - 0.28 * lee, 0.90 - 0.28 * lee, chance3(3.3 * x + 23, 1.2 * (a1 * p + b1 * q + y1 * r) + 23, 3.3 * z + 23));
  };
}

// ---- the tile under a place, as it is drawn: its three corners and their shares
const _chart = {};
export class Under {
  constructor(lod) { this.lod = lod; this.node = null; this.at = [0, 0, 0]; this.share = [0, 0, 0]; }
  find(dir) {
    const { face, u, v } = directionToCubeFaceUV(dir, _chart);
    let node = this.node;
    if (!node?.mesh || node.face !== face || u < node.u0 || u > node.u1 || v < node.v0 || v > node.v1) {
      node = this.lod.roots?.[face];
      while (node?.splitActive && node.children) node = node.children[(v >= (node.v0 + node.v1) / 2 ? 2 : 0) + (u >= (node.u0 + node.u1) / 2 ? 1 : 0)];
      while (node && !node.mesh?.visible) node = node.parent;
      if (!node?.mesh || !node.gridCells) return false;
      this.node = node;
    }
    const n = node.gridCells, x = clamp((u - node.u0) / (node.u1 - node.u0) * n, 0, n), y = clamp((v - node.v0) / (node.v1 - node.v0) * n, 0, n);
    const i = Math.min(n - 1, Math.floor(x)), j = Math.min(n - 1, Math.floor(y)), s = x - i, t = y - j, a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
    const { at, share } = this;
    if (node.mesh.geometry.ridgeDiagonals?.[j * n + i]) {
      at[0] = a; at[1] = s > t ? b : c; at[2] = d;
      share[0] = 1 - Math.max(s, t); share[1] = Math.abs(s - t); share[2] = Math.min(s, t);
    } else if (s + t <= 1) {
      at[0] = a; at[1] = b; at[2] = c;
      share[0] = 1 - s - t; share[1] = s; share[2] = t;
    } else {
      at[0] = b; at[1] = d; at[2] = c;
      share[0] = 1 - t; share[1] = s + t - 1; share[2] = 1 - s;
    }
    return true;
  }
  /** One attribute there, with the part of its parent's that the tile still has. */
  read(name, delta, out) {
    const { attributes } = this.node.mesh.geometry, from = attributes[name], other = attributes[delta], morph = attributes.aLodMorph, size = out.length;
    out.fill(0);
    for (let k = 0; k < 3; k++) {
      const i = this.at[k], w = this.share[k], m = other ? morph.getX(i) * w : 0;
      for (let c = 0; c < size; c++) out[c] += from.getComponent(i, c) * w + (m ? other.getComponent(i, c) * m : 0);
    }
    return out;
  }
}

const _e = new THREE.Vector3(), _n = new THREE.Vector3(), _dir = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3(), _m = new THREE.Matrix4();
const position = [0, 0, 0], normal = [0, 0, 0], mat = [0, 0, 0], extra = [0, 0, 0, 0], height = [0, 0];

// How far from the middle of the world the ground is drawn under a stone.
function groundUnder(planet, rock, node) {
  const under = new Under(planet.lod); under.node = node;
  if (!under.find(_dir.copy(rock.up))) return 0;
  under.read('position', 'aPositionDelta', position); return _p.fromArray(position).add(under.node.mesh.position).dot(rock.up);
}

// The faces of the ground about a place, laid out over two level axes there. What
// is asked for next lies nearly always in the face that was asked for last.
const HELD = 12;                       // of each corner: its height, how it faces, what it is of
class Faces {
  constructor(under, foot, u, v, up) { Object.assign(this, { under, foot, u, v, up, list: [], last: null, s: 0, t: 0 }); }
  has(f, a, b) {
    const x = a - f.a, y = b - f.b; this.s = x * f.m0 + y * f.m1; this.t = x * f.m2 + y * f.m3;
    return this.s > -1e-3 && this.t > -1e-3 && this.s + this.t < 1.001;
  }
  find(a, b) {
    if (this.last && this.has(this.last, a, b)) return this.last;
    for (const f of this.list) if (this.has(f, a, b)) return this.last = f;
    const { under, foot, u, v, up } = this;
    if (!under.find(_dir.copy(foot).addScaledVector(u, a).addScaledVector(v, b).normalize())) return null;
    const { node } = under, [i, j, k] = under.at, same = this.list.find((f) => f.node === node && f.i === i && f.j === j && f.k === k);
    if (same) { this.has(same, a, b); return this.last = same; }
    const f = { node, i, j, k, of: new Float64Array(3 * HELD) }, at = [];
    for (let c = 0; c < 3; c++) {
      under.share.fill(0); under.share[c] = 1;
      under.read('position', 'aPositionDelta', position); under.read('normal', 'aNormalDelta', normal); under.read('aMat', 'aMatDelta', mat); under.read('aExtra', 'aExtraDelta', extra); under.read('aSurfaceHeight', null, height);
      _p.fromArray(position).add(node.mesh.position).sub(foot); at.push(_p.dot(u), _p.dot(v));
      f.of.set([_p.dot(up), ...normal, ...mat, height[0], ...extra], c * HELD);
    }
    const x0 = at[2] - at[0], y0 = at[3] - at[1], x1 = at[4] - at[0], y1 = at[5] - at[1], area = x0 * y1 - x1 * y0;
    f.a = at[0]; f.b = at[1]; f.m0 = y1 / area; f.m1 = -x1 / area; f.m2 = -y0 / area; f.m3 = x0 / area;
    this.list.push(f); this.has(f, a, b); return this.last = f;
  }
  /** How high it is there, over the level through the place. */
  height(a, b) { const f = this.find(a, b); return f ? f.of[0] + (f.of[HELD] - f.of[0]) * this.s + (f.of[2 * HELD] - f.of[0]) * this.t : 0; }
}

// The way that loose things are driven at a place, along the ground: down the
// river on its bars, and elsewhere with the winds that a turning world has.
function drivenAt(planet, up, river, u, v) {
  _e.set(-up.y, up.x, 0); if (_e.lengthSq() < 1e-6) _e.set(1, 0, 0); _e.addScaledVector(up, -_e.dot(up)).normalize(); _n.crossVectors(up, _e);
  const turn = 0.9 * (noise(planet.intSeed | 0, up.x * 140, up.z * 140 + up.y * 90) - 0.5) + (Math.cos(3 * Math.asin(clamp(up.y, -1, 1))) > 0 ? Math.PI : 0);
  let x = Math.cos(turn), z = Math.sin(turn);
  if (river) {
    const at = (a, b) => planet.groundAt(_q.copy(up).addScaledVector(_e, a / planet.R).addScaledVector(_n, b / planet.R).normalize()).river;
    const gx = at(4, 0) - at(-4, 0), gz = at(0, 4) - at(0, -4), long = Math.hypot(gx, gz);
    if (long > 0.5) { const side = x * -gz + z * gx < 0 ? -1 : 1; x = -gz / long * side; z = gx / long * side; }
  }
  _p.set(0, 0, 0).addScaledVector(_e, x).addScaledVector(_n, z); return [_p.dot(u), _p.dot(v)];
}

// How many steps along and across from each point of a grid lies the nearest of
// those that are marked: there and back over it, asking the neighbours.
function nearest(marked, na, nb) {
  const count = na * nb, X = new Int16Array(count).fill(999), Z = new Int16Array(count).fill(999);
  for (let n = 0; n < count; n++) if (marked[n]) X[n] = Z[n] = 0;
  const ask = (n, i, j, di, dj) => {
    const p = i + di, q = j + dj; if (p < 0 || q < 0 || p >= na || q >= nb) return;
    const m = q * na + p, x = X[m] + di, z = Z[m] + dj; if (X[m] !== 999 && (X[n] === 999 || x * x + z * z < X[n] * X[n] + Z[n] * Z[n])) { X[n] = x; Z[n] = z; }
  };
  for (let j = 0; j < nb; j++) {
    for (let i = 0; i < na; i++) { const n = j * na + i; ask(n, i, j, -1, 0); ask(n, i, j, 0, -1); ask(n, i, j, -1, -1); ask(n, i, j, 1, -1); }
    for (let i = na - 1; i >= 0; i--) ask(j * na + i, i, j, 1, 0);
  }
  for (let j = nb - 1; j >= 0; j--) {
    for (let i = na - 1; i >= 0; i--) { const n = j * na + i; ask(n, i, j, 1, 0); ask(n, i, j, 0, 1); ask(n, i, j, 1, 1); ask(n, i, j, -1, 1); }
    for (let i = 0; i < na; i++) ask(j * na + i, i, j, -1, 0);
  }
  return [X, Z];
}

// Evens out what lies over a grid, a few points about each: along it, and across.
function evened(of, na, nb, wide) {
  const line = new Float32Array(Math.max(na, nb)), many = 2 * wide + 1;
  for (const [rows, long, step, next] of [[nb, na, 1, na], [na, nb, na, 1]]) for (let r = 0; r < rows; r++) {
    const from = r * next; let sum = 0; for (let k = 0; k < long; k++) line[k] = of[from + k * step];
    for (let k = -wide; k < long; k++) { if (k + wide < long) sum += line[k + wide]; if (k - wide - 1 >= 0) sum -= line[k - wide - 1]; if (k >= 0) of[from + k * step] = sum / many; }
  }
}

// A scan of snow that lies in snow.
const melting = (kind, { role, flat }) => kind.drifts && role === 'snow' && !flat;

// The form of a stone that is drawn by one who stands beside it: what the ground
// does goes by that, or it would come through the stone here and gape there.
const formOf = ({ geometries: [near, next] }) => (next && (near.index?.count ?? near.attributes.position.count) > 36000 ? next : near);

/**
 * The ground about one stone: a grid along the stone's own two level axes, and how
 * high the ground is heaped at each point of it. Null for what the ground does
 * not cut. It stops for breath here and there: a stone is some milliseconds' work,
 * and a frame has only a part of one to spare.
 */
export function* heapSteps(planet, rock, biome, under) {
  const { asset, up } = rock, geometry = formOf(asset), u = new THREE.Vector3(1, 0, 0).applyQuaternion(rock.quaternion);
  u.addScaledVector(up, -u.dot(up)).normalize(); const v = new THREE.Vector3().crossVectors(up, u);
  if (!under.find(_dir.copy(up))) return null;
  under.read('position', 'aPositionDelta', position); under.read('normal', 'aNormalDelta', normal);
  const { node } = under, foot = new THREE.Vector3().fromArray(position).add(node.mesh.position), faces = new Faces(under, foot, u, v, up);
  const lean = 1 / Math.max(normal[0] * up.x + normal[1] * up.y + normal[2] * up.z, 0.3), su = -(normal[0] * u.x + normal[1] * u.y + normal[2] * u.z) * lean, sv = -(normal[0] * v.x + normal[1] * v.y + normal[2] * v.z) * lean, tilt = Math.hypot(su, sv);
  // the stone over those axes, heights counted from the ground under each point of it
  const points = geometry.attributes.position, count = points.count, A = new Float32Array(count), B = new Float32Array(count), Y = new Float32Array(count);
  const e = _m.compose(_p.copy(rock.root).sub(foot), rock.quaternion, _q.set(rock.scale, rock.tall, rock.scale)).elements, row = (w) => [0, 4, 8, 12].map((c) => w.x * e[c] + w.y * e[c + 1] + w.z * e[c + 2]), [a0, a1, a2, a3] = row(u), [b0, b1, b2, b3] = row(v), [y0, y1, y2, y3] = row(up);
  let top = 0, lowA = Infinity, highA = -Infinity, lowB = Infinity, highB = -Infinity; const sunk = sunkRim(rock);
  for (let i = 0; i < count; i++) {
    if (i % 4096 === 4095) yield;
    const x = points.getX(i), z = points.getZ(i), y = points.getY(i) - (sunk ? sunk(x, z) / rock.tall : 0), a = A[i] = a0 * x + a1 * y + a2 * z + a3, b = B[i] = b0 * x + b1 * y + b2 * z + b3, over = Y[i] = y0 * x + y1 * y + y2 * z + y3 - faces.height(a, b);
    if (over > top) top = over;
    if (over > (asset.flat ? 0.004 : -0.05) && over < 0.4) { if (a < lowA) lowA = a; if (a > highA) highA = a; if (b < lowB) lowB = b; if (b > highB) highB = b; }
  }
  if (top < 0.05 || highA - lowA < 0.03 || highB - lowB < 0.03) return null;
  yield;
  const land = planet.landform ? planet.groundAt(up) : null, river = land && land.river < 45 && land.rel < 0.24 + 0.018 * Math.max(0, land.river);
  // (what grows about a stone that lies near the sea is as often grass as beach)
  let strand = 0, stony = 0; if (planet.landform && planet.hasLiquid) { const h = foot.length() - planet.R - planet.seaLevel; if (h < 8) [strand, stony] = beachAt(planet, foot.x, foot.y, foot.z, h, tilt); }
  // (nor does snow lie in heaps where it is steep, or melting away)
  const wild = KIND_OF[biome] ?? 'soil', lies = wild === 'snow' && (tilt > 1.1 || biome === 'snow' && snowThere(planet, up) < 0.8) ? 'stony' : wild;
  const kind = KINDS[(river || strand * stony > 0.3) && lies !== 'snow' ? 'bar' : strand > 0.5 ? 'sand' : biome === 'shore' && planet.landform ? 'soil' : lies], seed = mixBits((Math.round(rock.bed) ^ Math.imul(Math.round(rock.cover) + 1, 0x9e3779b1)) >>> 0);
  if (!kind.drifts && (asset.flat || asset.longest * rock.scale < LEAST)) return null;
  const round = 0.5 * Math.sqrt((highA - lowA) * (highB - lowB)), most = asset.flat ? 0.16 : clamp(1.35 * kind.wide * round, 0.14, 1.1) + (kind.tail ? 0.25 * round : 0), cell = clamp(Math.sqrt((highA - lowA + 2 * most) * (highB - lowB + 2 * most) / POINTS), 0.026, 0.12);
  const from = [lowA - most - cell, lowB - most - cell], na = Math.ceil((highA - lowA + 2 * most) / cell) + 3, nb = Math.ceil((highB - lowB + 2 * most) / cell) + 3, size = na * nb;
  // Over each point: where the stone first begins above the ground, and whether that
  // is the top of something or the underside; the lowest top; and its flank, where
  // that has gone down.
  const first = new Float32Array(size).fill(9), topside = new Uint8Array(size), lid = new Float32Array(size).fill(9), flank = new Float32Array(size).fill(-9), crown = asset.flat ? new Float32Array(size) : null;
  const index = geometry.index?.array, total = index ? index.length : count;
  for (let f = 0; f < total; f += 3) {
    if (f % 6144 === 6141) yield;
    const p = index ? index[f] : f, q = index ? index[f + 1] : f + 1, r = index ? index[f + 2] : f + 2; if (Y[p] < -0.3 && Y[q] < -0.3 && Y[r] < -0.3) continue;
    const pa = (A[p] - from[0]) / cell, pb = (B[p] - from[1]) / cell, xa = (A[q] - A[p]) / cell, xb = (B[q] - B[p]) / cell, za = (A[r] - A[p]) / cell, zb = (B[r] - B[p]) / cell, area = xa * zb - za * xb; if (Math.abs(area) < 1e-7) continue;
    const i0 = Math.max(0, Math.ceil(pa + Math.min(0, xa, za) - 1e-4)), i1 = Math.min(na - 1, Math.floor(pa + Math.max(0, xa, za) + 1e-4)), j0 = Math.max(0, Math.ceil(pb + Math.min(0, xb, zb) - 1e-4)), j1 = Math.min(nb - 1, Math.floor(pb + Math.max(0, xb, zb) + 1e-4));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = i - pa, z = j - pb, s = (x * zb - za * z) / area, t = (xa * z - x * xb) / area; if (s < -1e-4 || t < -1e-4 || s + t > 1.0002) continue;
      const n = j * na + i, y = Y[p] + (Y[q] - Y[p]) * s + (Y[r] - Y[p]) * t;
      if (y <= 0) { if (area > 0 && y > flank[n]) flank[n] = y; continue; }
      if (y < first[n]) { first[n] = y; topside[n] = area > 0 ? 1 : 0; } if (area > 0 && y < lid[n]) lid[n] = y; if (crown && y > crown[n]) crown[n] = y;
    }
  }
  if (crown) {
    // Broken stone that lies in snow is half filled with it: that is as deep there as
    // the stones stand high about the place, no more than half of it, and so a little
    // higher at each of them than between two. What hardly stands out of that is under it.
    const soft = crown, wide = Math.max(1, Math.round(0.045 / cell)); let whole = 0; for (let n = 0; n < size; n++) if (crown[n] > 0.004) whole++; if (whole < 12) return null;
    for (let turn = 0; turn < 3; turn++) { yield; evened(soft, na, nb, wide); }
    for (let n = 0; n < size; n++) { const a = n % na * cell, b = Math.floor(n / na) * cell; soft[n] = kind.sinks * soft[n] * (0.75 + 0.5 * noise(seed, a * 2.3, b * 2.3)) + 0.006 * smooth(0.002, 0.02, soft[n]); }
    for (let i = 0; i < na; i++) soft[i] = soft[size - 1 - i] = 0; for (let j = 0; j < nb; j++) soft[j * na] = soft[j * na + na - 1] = 0;
    return yield* settled({ rock, node, foot, faces, u, v, from, cell, na, nb, first, topside, lid, flank, kind, base: 0.2, shown: Math.min(top, 0.15), seed, su, sv, wind: drivenAt(planet, up, false, u, v), middle: [0, 0], lee: 0, broad: 1 }, soft, 0.03, 2);
  }
  // (what bulges out over its foot is the stone's own shape and stays so from a hand's
  // breadth up; what hangs there with nothing under it is filled)
  const body = Math.min(top, 1.2 * round), fill = Math.min(kind.fill, kind.bed ? 0.03 + 0.32 * body : (kind.drifts ? 0.24 : 0.17) * body), least = kind.drifts ? fill : Math.min(fill, clamp(0.2 * body, 0.03, kind.bed ? 0.14 : 0.10)), over = kind.bed ? 0.02 : kind.drifts ? 0.018 : Math.min(0.02, 0.05 * body), stone = new Uint8Array(size), clear = new Uint8Array(size); let area = 0, ma = 0, mb = 0;
  yield;
  const [XS, ZS] = nearest(topside, na, nb);
  for (let n = 0; n < size; n++) { if (first[n] < 9 && (topside[n] || first[n] < least + (fill - least) * smooth(0.10, 0.34, Math.hypot(XS[n], ZS[n]) * cell))) { stone[n] = 1; area++; ma += n % na; mb += Math.floor(n / na); } else clear[n] = 1; }
  if (area < 6) return null;
  ma = from[0] + ma / area * cell; mb = from[1] + mb / area * cell; area *= cell * cell;
  // (a trunk with its roots in the air is no taller, to the ground, than it is thick)
  const shown = Math.min(top, 1.6, (asset.wood ? 0.55 : 1.1) * Math.sqrt(area)), half = Math.sqrt(area / Math.PI), base = clamp(shown / 0.7, 0.2, 1.3) * kind.high * (0.85 + 0.3 * unit(seed, 1)), [wa, wb] = drivenAt(planet, up, river, u, v);
  const [X, Z] = nearest(stone, na, nb), [XI, ZI] = nearest(clear, na, nb), H = new Float32Array(size), D = new Float32Array(size), lobes = 2.4 / clamp(asset.longest * rock.scale, 0.4, 2.2);
  let lee = 0, broad = 0; for (let n = 0; n < size; n++) if (stone[n]) { const a = from[0] + n % na * cell - ma, b = from[1] + Math.floor(n / na) * cell - mb; lee = Math.max(lee, a * wa + b * wb); broad = Math.max(broad, Math.abs(a * wb - b * wa)); }
  yield;
  // (snow half covers what is no bigger than a fist)
  const buried = kind.drifts ? 0.45 * (1 - smooth(0.2, 0.42, asset.longest * rock.scale)) : 0, trail = Math.min(1.5, 0.7 * broad + 0.8 * shown) * kind.tail, pit = clamp(0.14 + 0.3 * shown, 0.14, 0.45);
  const fineK = 1 - smooth(0.05, 0.13, cell), finerK = 1 - smooth(0.025, 0.06, cell), bank = new Float32Array(size).fill(-9), packed = kind.drifts ? packedAt({ rock, foot, u, v, wind: [wa, wb] }) : null;
  for (let n = 0; n < size; n++) {
    if (n % 1024 === 1023) yield;
    const a = from[0] + n % na * cell - ma, b = from[1] + Math.floor(n / na) * cell - mb, away = Math.hypot(a, b) || 1, along = (a * wa + b * wb) / away, upwind = smooth(0.05, 0.85, -along), behind = smooth(0.05, 0.85, along);
    const d = D[n] = stone[n] ? -Math.max(0, Math.hypot(XI[n], ZI[n]) - 0.5) * cell : Math.max(0, Math.hypot(X[n], Z[n]) - 0.5) * cell; if (d > most + cell) continue;
    const lobe = noise(seed, a * lobes + 31.7, b * lobes - 12.3) * 0.7 + noise(seed + 7, a * lobes * 2.7, b * lobes * 2.7) * 0.3, dug = kind.dug[0] * upwind + kind.dug[1] * behind;
    // (soil creeps down a hillside and is held up by what stands in it)
    const held = tilt > 0.02 ? 0.25 * Math.min(shown, 0.9) * tilt * Math.max(0, (a * su + b * sv) / (away * tilt)) : 0, side = Math.max(0.2, 1 + kind.upwind * upwind + kind.lee * behind);
    // (two centimetres here and twelve there, at a stone as high as a table's foot)
    const wall = Math.max(buried * shown * (0.75 + 0.5 * lobe), Math.min(0.3, 0.03 + 0.3 * shown, 0.006 + 0.12 * base * (kind.round + (1 - kind.round) * smooth(0.14, 0.9, lobe)) * side + held)), reach = clamp(kind.wide * half * (0.6 + 0.8 * lobe) * (0.75 + 0.25 * side), Math.max(kind.bed ? 0.1 : 0.06, 2 * wall), most);
    const t = clamp(d / reach); let h = d < 0 ? wall : wall * (1 - 0.4 * dug) * (1 - t) * (1 - t) * (1 + 0.5 * t);
    if (d >= 0) {
      if (dug > 0) { const r = (d - pit) / (0.7 * pit); h += dug * base * 0.05 * Math.max(0, 1 - r * r) ** 2 * (0.5 + lobe); }
      if (trail > 0.1) {
        const past = a * wa + b * wb - lee * 0.8, aside = (a * wb - b * wa) / (broad * (0.72 - 0.4 * clamp(past / trail)));
        if (past > -0.3 && past < trail) h = Math.max(h, base * 0.09 * (1 - smooth(0, 1, past / trail)) * Math.exp(-1.7 * aside * aside) * (0.75 + 0.5 * lobe) * smooth(-0.3, 0.05, past));
      }
      const fine = (noise(seed + 3, a * 5.5, b * 5.5) - 0.5) * 0.7 * fineK + (noise(seed + 5, a * 13, b * 13) - 0.5) * 0.45 * finerK;
      h = h * (1 + 1.25 * kind.lump * fine) + 0.016 * kind.lump * fine * smooth(0, 0.03, h);
    }
    if (packed && d < 0.16) h += Math.min(0.045, 0.12 * shown) * packed(a + ma, b + mb, faces.height(a + ma, b + mb) + h) * (1 - smooth(0.02, 0.16, d));
    H[n] = h; if (!stone[n]) continue;
    if (!topside[n]) bank[n] = first[n] + (kind.bed ? clamp(wall, 0.015, 0.12) : clamp(0.6 * wall, 0.7 * over, 0.03));
  }
  yield;
  // Many a stone runs out into a shelf at its rim, as flat as the ground. What is
  // loose covers that, as far in as where the stone begins to stand up; but a stone
  // that is all shelf is not buried for it. (And the rim that a scan is let go under
  // by goes down in points, however steep it is. Of a scan of snow it is snow itself, a
  // hand thick: lying on snow that is a sheet of paper, and goes under whole.)
  const queue = new Int32Array(size), even = lid.slice(), rise = (n, by) => { const p = even[n - by], q = even[n + by]; return p < 9 && q < 9 ? Math.abs(p - q) / (2 * cell) : p < 9 ? Math.abs(p - even[n]) / cell : q < 9 ? Math.abs(q - even[n]) / cell : 0; };
  for (let j = 2; j < nb - 2; j++) for (let i = 2; i < na - 2; i++) { const n = j * na + i; if (lid[n] > 8) continue; let sum = 0, many = 0; for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const m = n + q * na + p; if (lid[m] < 9) { sum += lid[m]; many++; } } even[n] = sum / many; }
  const melts = melting(kind, asset), share = melts ? 0.46 : 0.4;
  for (let most = Math.min(0.11, (kind.bed ? 0.24 : melts ? 0.26 : 0.14) * body) * (kind.laps ?? 1); most > 0.012; most *= melts ? 0.85 : 0.6) {
    const under = (n) => lid[n] < 9 && lid[n] - Math.max(H[n], 0) < (kind.bed || lid[n] < (melts ? 0.45 : 0.3) * (kind.laps ?? 1) * body ? most : 0.35 * most) && (sunk && lid[n] - Math.max(H[n], 0) < (melts ? 0.11 : 0.08) || Math.hypot(rise(n, 1), rise(n, na)) < 0.8), seen = new Uint8Array(size); let last = 0, whole = 0;
    for (let j = 1; j < nb - 1; j++) for (let i = 1; i < na - 1; i++) { const n = j * na + i; if (lid[n] > 8) continue; whole++; if ((lid[n - 1] > 8 || lid[n + 1] > 8 || lid[n - na] > 8 || lid[n + na] > 8) && under(n)) { seen[n] = 1; queue[last++] = n; } }
    for (let k = 0; k < last; k++) for (const n of [queue[k] - 1, queue[k] + 1, queue[k] - na, queue[k] + na]) if (!seen[n] && under(n)) { seen[n] = 1; queue[last++] = n; }
    if (last > share * whole) continue;
    for (let k = 0; k < last; k++) bank[queue[k]] = Math.max(bank[queue[k]], lid[queue[k]] + over);
    break;
  }
  yield;
  // Where the stone hangs out over its foot the ground rises to meet it. What one
  // point of that asks for it has for a hand's breadth about it, or there would be
  // peaks; and it comes down from there as steep as it can lie, and then less.
  const about = Math.max(1, Math.round(0.06 / cell)), spread = new Float32Array(size).fill(-9);
  for (let n = 0; n < size; n++) if (bank[n] > 0) { const i = n % na; for (let p = Math.max(0, i - about); p <= Math.min(na - 1, i + about); p++) spread[n - i + p] = Math.max(spread[n - i + p], bank[n] - 0.2 * cell * Math.abs(p - i)); }
  for (let n = 0; n < size; n++) if (spread[n] > 0) for (let q = Math.max(-about, -Math.floor(n / na)); q <= about; q++) { const m = n + q * na; if (m < size) bank[m] = Math.max(bank[m], spread[n] - 0.2 * cell * Math.abs(q)); }
  const down = (h, far) => (h > 0 ? h - far * Math.min(kind.steep, 2.3 * Math.sqrt(h)) : -9), askew = cell * Math.SQRT2;
  for (let j = 1; j < nb; j++) for (let i = 1; i < na - 1; i++) { const n = j * na + i; bank[n] = Math.max(bank[n], down(bank[n - 1], cell), down(bank[n - na], cell), down(bank[n - na - 1], askew), down(bank[n - na + 1], askew)); }
  for (let j = nb - 2; j >= 0; j--) for (let i = na - 2; i > 0; i--) { const n = j * na + i; bank[n] = Math.max(bank[n], down(bank[n + 1], cell), down(bank[n + na], cell), down(bank[n + na + 1], askew), down(bank[n + na - 1], askew)); }
  const cap = (kind.cap ?? 0.3) * top;
  for (let n = 0; n < size; n++) { if (bank[n] > 0) { const k = clamp(0.5 + (bank[n] - H[n]) / 0.06); H[n] += (bank[n] - H[n]) * k + 0.015 * k * (1 - k); } if (H[n] > cap) H[n] = cap; }
  yield;
  return yield* settled({ rock, node, foot, faces, u, v, from, cell, na, nb, first, topside, lid, flank, kind, base, shown, seed, su, sv, wind: [wa, wb], middle: [ma, mb], lee, broad }, H, over, clamp(Math.round(Math.max(highA - lowA, highB - lowB) / (FOOT_LONG - 1) / cell) + 1, 2, 4));
}

// The heap about a stone, once it is known how high it is to be over its grid.
function* settled(heap, H, over, wears) {
  // The steps of the grid's own outline are worn off it, and all that is finer than
  // the table that the stone is cut by can say. (Nor does a stone run out into it as
  // thin as paper: it begins where it stands a little higher.)
  const { cell, na, nb, first, topside, lid, flank, kind } = heap, size = na * nb, stone = new Uint8Array(size), clear = new Uint8Array(size), D = new Float32Array(size), melts = melting(kind, heap.rock.asset); let worn = H, spare = new Float32Array(size);
  const left = () => { let whole = 0, some = 0; for (let n = 0; n < size; n++) if (lid[n] < 9) { whole++; if (lid[n] > worn[n]) some++; } return some / whole; };
  // (of a scan of snow all of its rim that is thin, so long as enough of the rest still stands out)
  for (const thin of melts ? [0.05, 0.035, 0.022] : [1.25 * over]) {
    if (melts) { worn = H.slice(); yield; }
    for (let turn = 0; turn < wears; turn++) {
      if (turn === wears - 1 || melts || heap.rock.asset.flat) for (let n = 0; n < size; n++) if (lid[n] < 9 && lid[n] > worn[n] - 0.8 * over && lid[n] < worn[n] + thin) worn[n] = lid[n] + 0.8 * over;
      for (let j = 1; j < nb - 1; j++) for (let i = 1; i < na - 1; i++) { const n = j * na + i; spare[n] = 0.25 * worn[n] + 0.125 * (worn[n - 1] + worn[n + 1] + worn[n - na] + worn[n + na]) + 0.0625 * (worn[n - na - 1] + worn[n - na + 1] + worn[n + na - 1] + worn[n + na + 1]); }
      [worn, spare] = [spare, worn];
    }
    if (!melts) break; for (let n = 0; n < size; n++) if (lid[n] < 9 && lid[n] > worn[n] - 0.003 && lid[n] < worn[n] + 0.6 * thin) worn[n] = lid[n] + 0.003;
    if (left() > 0.42) break;
  }
  // (what is flat is not to be buried by it)
  if (!kind.bed && !heap.rock.asset.flat) for (let turn = 0; turn < 4; turn++) { if (left() > (melts ? 0.4 : 0.55)) break; for (let n = 0; n < size; n++) worn[n] *= 0.6; }
  for (let i = 0; i < na; i++) worn[i] = worn[size - 1 - i] = 0; for (let j = 0; j < nb; j++) worn[j * na] = worn[j * na + na - 1] = 0;
  yield;
  // How far it is to the stone where the ground now is, to a part of a step: the
  // shade that lies along the foot of it is not as wide as one.
  const within = (n) => first[n] < 9 && lid[n] > worn[n] && (topside[n] || first[n] < worn[n] + 0.015), gap = (n) => worn[n] - (topside[n] ? first[n] : flank[n]);
  for (let n = 0; n < size; n++) { const is = within(n) ? 1 : 0; stone[n] = is; clear[n] = 1 - is; }
  const [XW, ZW] = nearest(stone, na, nb), [XO, ZO] = nearest(clear, na, nb); for (let n = 0; n < size; n++) D[n] = stone[n] ? (0.5 - Math.hypot(XO[n], ZO[n])) * cell : (Math.hypot(XW[n], ZW[n]) - 0.5) * cell;
  for (let j = 1; j < nb - 1; j++) for (let i = 1; i < na - 1; i++) {
    const n = j * na + i; if (!stone[n]) continue; let sum = 0, many = 0;
    for (const m of [n - 1, n + 1, n - na, n + na]) if (!stone[m]) { const g = topside[n] ? Math.max(1e-3, -gap(n)) : 0, o = gap(m); sum += o < 1 && g ? clamp(g / (g + Math.max(o, 1e-3)), 0.05, 0.95) : 0.5; many++; }
    if (!many) continue; const off = sum / many; D[n] = -off * cell;
    for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) { const m = n + q * na + p; if (!stone[m]) D[m] = Math.min(D[m], (Math.hypot(p, q) - off) * cell); }
  }
  yield;
  // (and a stone that hardly shows there throws hardly any, nor a scan of snow where it slopes down into this)
  const low = new Float32Array(size); for (let j = 2; j < nb - 2; j++) for (let i = 2; i < na - 2; i++) {
    const n = j * na + i; if (Math.abs(D[n]) > 0.12) continue; let stands = 0; for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) { const m = n + q * na + p; if (stone[m]) stands = Math.max(stands, topside[m] ? first[m] - worn[m] : 0.1); } low[n] = melts ? 0.2 * (1 - smooth(0.6, 1.4, stands / (2 * cell))) : kind.drifts ? 0.2 * (1 - smooth(0.015, 0.06, stands)) : 0.06 * (1 - smooth(0.02, 0.10, stands));
  }
  for (let n = 0; n < size; n++) D[n] += low[n];
  // Behind the ragged edge of the stone it rises, as far as the stone hides it: what
  // shows between two grains there is more of the same, and not the stone's inside.
  const inside = worn.slice(); for (let n = 0; n < size; n++) if (stone[n]) inside[n] = Math.max(worn[n], Math.min(worn[n] + Math.min(topside[n] ? 0.05 : 0.02, 1.5 * Math.max(0, -D[n] - 1.05 * cell)), lid[n] - 0.02));
  // (the middle of what it lies on, and how far from there it may reach)
  const peak = lid.slice(); for (let n = 0; n < size; n++) if (!stone[n]) peak[n] = 0;
  const { rock, foot, u, v, from } = heap, at = foot.clone().addScaledVector(u, from[0] + (na - 1) * cell / 2).addScaledVector(v, from[1] + (nb - 1) * cell / 2);
  return { ...heap, high: worn, inside, away: D, peak, at, wide: Math.hypot(na - 1, nb - 1) * cell / 2 };
}

// How far off the stone a place is taken to be for its shade: where the heap runs
// out it is as far as all other ground, or there would be a line there.
const thought = (d, h) => d + 0.6 * (1 - clamp(h / 0.012)) * smooth(0.06, 0.14, d);

/**
 * A heap among others. Where two run into each other the ground goes over from the one
 * to the other in a hollow, not at a crease, and it lies the same in the grid of either:
 * as high as both would have it, a little over the higher one where they are alike.
 * `met`: the ones that it does run into; `left`: where it leaves the ground to one of
 * them, whose grid is finer; `gave`: which those are.
 */
export function* joinSteps(heap, others) {
  const { foot, u, v, from, cell, na, nb, high, inside, away, kind } = heap, size = na * nb, met = [], gave = [], left = new Uint8Array(size); let more = null, open, least, loose, share, peak;
  for (const other of others) {
    if (other === heap || heap.at.distanceTo(other.at) > heap.wide + other.wide) continue;
    const { cell: c, na: n1, nb: n2, high: its, away: off } = other, like = other.kind === kind, finer = c < 0.98 * cell && other.rock.asset.longest * other.rock.scale >= LEAST; let meets = false, gives = false;
    _p.copy(foot).addScaledVector(u, from[0]).addScaledVector(v, from[1]).sub(other.foot);
    const x0 = (_p.dot(other.u) - other.from[0]) / c, z0 = (_p.dot(other.v) - other.from[1]) / c, xi = u.dot(other.u) * cell / c, xj = v.dot(other.u) * cell / c, zi = u.dot(other.v) * cell / c, zj = v.dot(other.v) * cell / c;
    for (let j = 0; j < nb; j++) for (let i = 0; i < na; i++) {
      const x = x0 + i * xi + j * xj, z = z0 + i * zi + j * zj; if (!(x >= 0 && z >= 0 && x < n1 - 1 && z < n2 - 1)) continue;
      const p = Math.floor(x), q = Math.floor(z), m = q * n1 + p, s = x - p, t = z - q, w0 = (1 - s) * (1 - t), w1 = s * (1 - t), w2 = (1 - s) * t, w3 = s * t;
      const h = its[m] * w0 + its[m + 1] * w1 + its[m + n1] * w2 + its[m + n1 + 1] * w3; if (h < 1e-3) continue;
      if (!more) { more = new Float32Array(size); open = new Float32Array(size).fill(1); least = new Float32Array(size).fill(9); loose = new Float32Array(size); share = new Float32Array(size); peak = heap.peak.slice(); }
      const n = j * na + i, hh = h * h, d = thought(off[m] * w0 + off[m + 1] * w1 + off[m + n1] * w2 + off[m + n1 + 1] * w3, h); more[n] += hh; least[n] = Math.min(least[n], d); open[n] *= 1 - Math.exp(-Math.max(d, 0) / WIDE);
      peak[n] = Math.max(peak[n], other.peak[m + (s > 0.5 ? 1 : 0) + (t > 0.5 ? n1 : 0)]);
      if (like) { const of = other.loose ??= its.map((_, k) => looseAt(other, k)); loose[n] += hh * (of[m] * w0 + of[m + 1] * w1 + of[m + n1] * w2 + of[m + n1 + 1] * w3); share[n] += hh; }
      if (h > 0.003 && high[n] > 0.003) meets = true; if (finer && h > 0.008) { left[n] = 1; gives = true; }
    }
    if (meets) met.push(other); if (gives) gave.push(other);
    yield;
  }
  if (!more) return { ...heap, met, gave };
  const all = high.slice(), within = inside.slice(), off = away.slice(), lies = new Float32Array(size);
  for (let n = 0; n < size; n++) {
    const own = Math.max(high[n], 0) ** 2; lies[n] = looseAt(heap, n); if (!more[n]) continue;
    all[n] = Math.sqrt(own + more[n]); within[n] += all[n] - high[n]; if (share[n]) lies[n] = (own * lies[n] + loose[n]) / (own + share[n]);
    // (each takes a part of the light that the other leaves)
    const d = Math.min(away[n], least[n]); off[n] = d <= 0 ? d : -WIDE * Math.log(1 - (1 - Math.exp(-away[n] / WIDE)) * open[n]);
  }
  // What the one leaves out of the ground the other may cover: nothing stands there
  // then, and it is as far as from the next that does.
  const stone = new Uint8Array(size); let gone = 0, any = 0; for (let n = 0; n < size; n++) if (peak[n] > 0) { if (peak[n] > all[n]) { stone[n] = 1; any = 1; } else gone++; }
  if (gone && any) { yield; const [X, Z] = nearest(stone, na, nb); for (let n = 0; n < size; n++) if (!stone[n]) off[n] = Math.max(off[n], (Math.hypot(X[n], Z[n]) - 1.25) * cell); }
  return { ...heap, own: high, high: all, inside: within, away: off, loose: lies, met, gave, left };
}

// ---- the mesh
const FIELDS = [['aLocal', 3], ['aPositionDelta', 3]], SURFACE = [['aMat', 3], ['aSurfaceHeight', 2], ['aExtra', 4], ['aNormalDelta', 3], ['aMatDelta', 3], ['aExtraDelta', 4]];
const strideOf = (fields) => fields.reduce((n, [, size]) => n + size, 0), LOCAL = strideOf(FIELDS), OVER = strideOf(SURFACE);

/**
 * What lies there. Up to 1: so much of it is bare earth, a ragged hand's breadth or two
 * along the stone; the rest is what grows there. From 2 on: so much is small stones.
 * Under 0: so much is snow, whatever that was blown over; under -1, all of it is, and so
 * much more is packed against the stone there (laySteps).
 * About 5, on the bed of a bar: more than that where the water runs hard and leaves
 * only what is coarse, less in the lee of the stone, where it is sand.
 */
export function looseAt(heap, n) {
  if (heap.loose) return heap.loose[n];
  const { na, from, cell, high, away, kind, base, shown, seed, wind: [wa, wb], middle: [ma, mb], lee, broad } = heap, a = from[0] + n % na * cell, b = from[1] + Math.floor(n / na) * cell, spots = noise(seed + 11, a * 4.3, b * 4.3) - 0.5;
  if (kind.drifts) return -clamp(1.25 * Math.sqrt(Math.max(high[n], 0) / (heap.rock.asset.flat ? 0.05 : 0.1)) * (1 + 0.7 * (noise(seed + 17, a * 1.6, b * 1.6) - 0.5)) - 0.2);
  // (what grows there grows up to the stone: the earth is bare in places, or it would lie round the stone like a collar)
  if (kind.earth) return 0.98 * kind.coarse * smooth(0.3, 0.75, Math.exp(-Math.max(away[n], 0) / (0.03 + 0.05 * Math.min(shown, 1))) * (0.55 + 1.6 * spots)) * clamp(high[n] / 0.012);
  if (!kind.bed) return 2 + 0.98 * kind.coarse * smooth(0.25, 0.7, Math.exp(-Math.max(away[n], 0) / (0.12 + 0.16 * shown)) + 0.8 * spots) * clamp(high[n] / 0.012);
  const x = a - ma, z = b - mb, behind = smooth(0.2, 0.8, shown) * smooth(-0.15, 0.25, x * wa + z * wb - 0.85 * lee) * (1 - smooth(0.2, 0.7, Math.abs(x * wb - z * wa) / broad));
  return 5 + clamp(0.85 - 1.25 * behind + 0.7 * spots - 0.6 * Math.exp(-Math.max(away[n], 0) / 0.07), -1, 1);
}

/** The same at one go, and so with those above and below. */
export const heapOf = (...of) => atOnce(heapSteps(...of));
export const joined = (...of) => atOnce(joinSteps(...of));
export const layHeap = (heap) => atOnce(laySteps(heap));
export const lieOf = (...of) => atOnce(lieSteps(...of));
function atOnce(steps) { for (;;) { const { done, value } = steps.next(); if (done) return value; } }

/** The grid of one stone as a mesh, laid out as a tile of the ground has them: only what stands out of the ground, and a step more. */
export function* laySteps(heap) {
  const { faces, foot, u, v, from, cell, na, nb, high, own = high, inside, away, kind, left } = heap, { up } = heap.rock, size = na * nb, vertex = new Int32Array(size).fill(-1), index = [], open = (n) => away[n] > -DEEP - cell, stands = (n) => own[n] > 0.002 && open(n);
  for (let j = 0; j + 1 < nb; j++) for (let i = 0; i + 1 < na; i++) {
    const a = j * na + i, b = a + 1, c = a + na, d = c + 1; if (!(open(a) && open(b) && open(c) && open(d)) || !(stands(a) || stands(b) || stands(c) || stands(d)) || left && left[a] && left[b] && left[c] && left[d]) continue;
    if (Math.abs(high[a] - high[d]) < Math.abs(high[b] - high[c])) index.push(a, b, d, a, d, c); else index.push(a, b, c, b, d, c);
  }
  let many = 0; for (let k = 0; k < index.length; k++) { const n = index[k]; if (vertex[n] < 0) vertex[n] = many++; index[k] = vertex[n]; }
  const local = new Float32Array(many * LOCAL), surface = new Float32Array(many * OVER), place = new Float32Array(many * 3), facing = new Float32Array(many * 3), of = new Float64Array(HELD), packed = kind.drifts && !heap.rock.asset.flat ? packedAt(heap) : null;
  yield;
  for (let n = 0; n < size; n++) {
    if (n % 1024 === 1023) yield;
    const k = vertex[n]; if (k < 0) continue;
    const i = n % na, j = (n - i) / na, a = from[0] + i * cell, b = from[1] + j * cell, f = faces.find(a, b); if (!f) return null;
    for (let c = 0; c < HELD; c++) of[c] = f.of[c] + (f.of[HELD + c] - f.of[c]) * faces.s + (f.of[2 * HELD + c] - f.of[c]) * faces.t;
    // (it ends under what is drawn there without it: the plain ground, or the next stone's heap)
    const h = own[n] > 0.002 ? inside[n] : high[n] - own[n] + SUNK, d = thought(away[n], high[n]), x = u.x * a + v.x * b + up.x * (of[0] + h), y = u.y * a + v.y * b + up.y * (of[0] + h), z = u.z * a + v.z * b + up.z * (of[0] + h);
    place[k * 3] = x; place[k * 3 + 1] = y; place[k * 3 + 2] = z;
    let lies = looseAt(heap, n); if (packed && away[n] < 0.16) { const p = packed(a, b, of[0] + h) * (1 - smooth(0.05, 0.16, away[n])); lies = Math.min(lies, -smooth(0, 0.15, p)) - Math.max(0, p - 0.15); }
    local.set([foot.x + x, foot.y + y, foot.z + z, h, d / WIDE, lies], k * LOCAL);
    const g = 1 / Math.hypot(of[1], of[2], of[3]); surface.set([of[4], of[5], of[6], of[7] + h, 0, of[8], of[9], of[10], of[11], of[1] * g, of[2] * g, of[3] * g], k * OVER);
    const da = away[Math.min(n + 1, n - i + na - 1)] - away[Math.max(n - 1, n - i)], db = away[n + (j < nb - 1 ? na : 0)] - away[n - (j > 0 ? na : 0)], far = 1 / Math.max(Math.hypot(da, db), 1.6 * cell);
    surface.set([(u.x * da + v.x * db) * far, (u.y * da + v.y * db) * far, (u.z * da + v.z * db) * far], k * OVER + 12);   // (the way from the stone, and short where there is another across from it: footShade in ground-feet.js)
    // (it faces as the plain ground does there, and leans from that as it is heaped)
    const flat = 1 / Math.max(g * (of[1] * up.x + of[2] * up.y + of[3] * up.z), 0.3), ha = i > 0 && i < na - 1 ? (high[n + 1] - high[n - 1]) / 2 / cell : 0, hb = j > 0 && j < nb - 1 ? (high[n + na] - high[n - na]) / 2 / cell : 0;
    const nx = of[1] * g * flat - u.x * ha - v.x * hb, ny = of[2] * g * flat - u.y * ha - v.y * hb, nz = of[3] * g * flat - u.z * ha - v.z * hb, l = 1 / Math.hypot(nx, ny, nz); facing[k * 3] = nx * l; facing[k * 3 + 1] = ny * l; facing[k * 3 + 2] = nz * l;
  }
  return { local, surface, place, facing, index };
}

/**
 * The column of a stone in the table the shader reads: the heap as it lies over the
 * stone's own floor, counted as the shader counts, from the plane that is packed
 * into the stone. Deep inside the stone it falls away: there nothing stands before it.
 */
export function* lieSteps(heap, into, at, stride) {
  const { rock, foot, faces, u, v, from, cell, na, nb, high, away, kind } = heap, { up } = rock, geometry = formOf(rock.asset), [depth, slopeX, slopeZ] = unpackGround(rock.bed);
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox, floor = depth * rock.asset.about.size[1] * rock.tall, level = 1 / Math.hypot(1, slopeX, slopeZ), turned = max.z - min.z > max.x - min.x;
  const along = turned ? 'z' : 'x', across = turned ? 'x' : 'z', s0 = min[along] * rock.scale - 0.02, t0 = min[across] * rock.scale - 0.02;
  const ds = (FOOT_LONG - 1) / ((max[along] - min[along]) * rock.scale + 0.04), dt = (FOOT_WIDE - 1) / ((max[across] - min[across]) * rock.scale + 0.04);
  const e = _m.compose(_p.copy(rock.root).sub(foot), rock.quaternion, _q.set(1, 1, 1)).elements, row = (w) => [0, 4, 8, 12].map((c) => w.x * e[c] + w.y * e[c + 1] + w.z * e[c + 2]), [a0, a1, a2, a3] = row(u), [b0, b1, b2, b3] = row(v), [y0, y1, y2, y3] = row(up), [wa, wb] = heap.wind, blown = Math.atan2(a2 * wa + b2 * wb, a0 * wa + b0 * wb) / (2 * Math.PI);
  into.set([Math.round(rock.bed), Math.round(rock.cover), s0, t0], at); into.set([ds, dt, kind.drifts ? -1 - (blown - Math.floor(blown)) : kind.grain, turned ? 1 : 0], at + stride);
  const bury = melting(kind, rock.asset) ? 0.012 : kind.drifts && rock.asset.flat ? 0.008 : 0;   // (nor does a crumb of a rim or a chip look out of snow)
  const heaped = (a, b) => {
    const x = (a - from[0]) / cell, z = (b - from[1]) / cell; if (!(x >= 0 && z >= 0 && x < na - 1 && z < nb - 1)) return 0;
    const i = Math.floor(x), j = Math.floor(z), n = j * na + i, s = x - i, t = z - j, mix = (f) => (f(n) * (1 - s) + f(n + 1) * s) * (1 - t) + (f(n + na) * (1 - s) + f(n + na + 1) * s) * t;
    return mix((k) => high[k] - 3 * Math.max(0, -away[k] - DEEP));
  };
  for (let k = 0, held = 0; k < FOOT_LONG * FOOT_WIDE; k++) {
    if (k % 480 === 479) yield;
    const s = s0 + k % FOOT_LONG / ds, t = t0 + Math.floor(k / FOOT_LONG) / dt, x = turned ? t : s, z = turned ? s : t, plane = floor + slopeX * x + slopeZ * z; let y = plane;
    for (let turn = 0; turn < 3; turn++) { const a = a0 * x + a1 * y + a2 * z + a3, b = b0 * x + b1 * y + b2 * z + b3; y += (faces.height(a, b) + heaped(a, b) - (y0 * x + y1 * y + y2 * z + y3)) / Math.max(y1, 0.3); }
    const lies = (y - plane) * level + bury; if (k & 1) into[at + (2 + (k >> 3)) * stride + ((k & 7) >> 1)] = heightWord(held, lies); else held = lies;
  }
}

/** A small map of it, for the grass: how far off the stone is and how high the ground, over the whole grid. */
export function turfOf({ rock, foot, faces, u, v, from, cell, na, nb, high, away, shown, su, sv }) {
  const map = new Float32Array(TURF_BOXES * 12), ha = (na - 1) * cell / 2, hb = (nb - 1) * cell / 2, a = from[0] + ha, b = from[1] + hb;
  map.set([1.4 * Math.hypot(ha, hb), u.x, u.y, u.z, ha, v.x, v.y, v.z, hb], 3); map.set([shown, su, sv], 12 + TURF_SIDE ** 2);
  for (let k = 0; k < TURF_SIDE ** 2; k++) {
    const x = k % TURF_SIDE / (TURF_SIDE - 1) * (na - 1), z = Math.floor(k / TURF_SIDE) / (TURF_SIDE - 1) * (nb - 1), i = Math.min(na - 2, Math.floor(x)), j = Math.min(nb - 2, Math.floor(z)), n = j * na + i, s = x - i, t = z - j;
    const at = (f) => (f[n] * (1 - s) + f[n + 1] * s) * (1 - t) + (f[n + na] * (1 - s) + f[n + na + 1] * s) * t; map[12 + k] = heightWord(at(away), at(high));
  }
  return { centre: foot.clone().addScaledVector(u, a).addScaledVector(v, b).addScaledVector(rock.up, faces.height(a, b)), map };
}

function geometryOf({ local, surface, place, facing, index }) {
  const geometry = new THREE.BufferGeometry(), many = place.length / 3;
  for (const [fields, list] of [[FIELDS, local], [SURFACE, surface]]) {
    const pack = new THREE.InterleavedBuffer(list, strideOf(fields)); let offset = 0;
    for (const [name, size] of fields) { geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(pack, size, offset)); offset += size; }
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(place, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(facing, 3));
  // Less than nothing: the ground's shader knows a heap by it (terrain-wgsl.js).
  geometry.setAttribute('aLodMorph', new THREE.BufferAttribute(new Float32Array(many).fill(-1), 1));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  geometry.isStreamedGrid = true;
  geometry.computeBoundingSphere();
  return geometry;
}

// About how far from its middle the ground that is heaped at a stone may reach.
const spanOf = ({ asset, scale }) => { const long = asset.longest * scale; return 0.1 + 0.5 * long + (asset.flat ? 0.1 : Math.min(1.25, 0.94 * long)); };

/** The heaps about the stones that the walker can see the feet of. */
export class GroundHeaps {
  constructor() {
    this.planet = null;
    this.raised = new Map();      // stone: what is heaped there by itself, and the ground that was worked out on
    this.held = new Map();        // stone: its mesh, the tile it was laid on, its slot in the table, the heaps it runs into
    this.job = null;              // the one that is being made, a few steps to a frame
    this.count = 0;
    this.table = feet.value;
  }

  clear() {
    for (const [rock, entry] of this.held) this.drop(rock, entry);
    this.raised.clear();
    this.planet = this.job = null;
  }

  drop(rock, { mesh, slot }) {
    this.held.delete(rock);
    for (const lot of [barHeaps, turfHeaps]) if (lot.held.delete(rock)) lot.version++;
    if (mesh) { mesh.removeFromParent(); mesh.geometry.dispose(); }
    if (slot >= 0) { const { data } = this.table.image; for (let row = 0; row < FOOT_ROWS; row++) data.fill(0, (row * FOOT_SLOTS + slot) * 4, (row * FOOT_SLOTS + slot + 1) * 4); this.table.needsUpdate = true; }
  }

  // A slot near the one its word points to, if there is one.
  claim(rock) {
    const { data } = this.table.image, from = footSlot(Math.round(rock.bed));
    for (let k = 0; k < FOOT_TRIES; k++) { const slot = (from + k) % FOOT_SLOTS; if (!data[slot * 4]) return slot; }
    return -1;
  }

  /** `near`: the stones that are near enough to the eye (heapReach), and the country each lies in. */
  update(planet, eye, near, budget = BUILD_MS) {
    const drawn = planet?.terrainMaterial?.userData.wgslWorld ? planet : null, now = performance.now();
    if (drawn !== this.planet) { this.clear(); this.planet = drawn; }
    if (!drawn) return;
    for (const [rock, { biome }] of this.raised) if (!near.size || !near.has(rock) && rock.root.distanceTo(eye) > heapReach(rock, biome) + 6) { this.raised.delete(rock); const entry = this.held.get(rock); if (entry) this.drop(rock, entry); }
    for (const [rock, entry] of this.held) {
      const tile = entry.node?.mesh;
      if (tile?.visible && tile.geometry.id === entry.tile) {
        // (one whose tile has settled into its own shape since is made again)
        const { version } = tile.geometry.attributes.aLodMorph;
        if (version !== entry.version) { entry.version = version; entry.moved = true; } else if (entry.moved) { entry.moved = false; entry.stale ||= Math.abs(groundUnder(planet, rock, entry.node) - entry.radius) > 0.004; }
      } else if (!entry.stale) {
        // Its tile has been split, or has come back. It stays till there is another,
        // so long as it does not stand off what is drawn there now.
        entry.stale = true; if (entry.mesh && Math.abs(groundUnder(planet, rock, null) - entry.radius) > 0.02) this.drop(rock, entry);
      }
    }
    for (const until = now + budget; ;) {
      this.job ??= this.next(eye, near, now);
      if (!this.job) break;
      if (!near.has(this.job.rock) || this.job.steps.next().done) this.job = null;
      if (performance.now() > until) break;
    }
    this.count = this.held.size;
  }

  // The nearest stone that has none, then one that another runs into since, and after those one that has to be made again.
  next(eye, near, now) {
    let best = null, least = Infinity;
    for (const [rock, biome] of near) {
      const entry = this.held.get(rock); if (entry && !(entry.apart || entry.stale && now > entry.again)) continue;
      const far = rock.root.distanceToSquared(eye) + (entry ? entry.stale ? 1e8 : 1e4 : 0); if (far < least) { least = far; best = { rock, biome }; }
    }
    if (!best) return null;
    const { rock, biome } = best, about = [...near].filter(([other]) => other !== rock && other.root.distanceTo(rock.root) < spanOf(rock) + spanOf(other));
    return { rock, steps: this.making(this.planet, rock, biome, about) };
  }

  // What is heaped at a stone by itself, on the ground as it is drawn now.
  *raise(planet, rock, biome) {
    const had = this.raised.get(rock); if (had?.node && had.node.mesh?.visible && had.node.mesh.geometry.id === had.tile && Math.abs(groundUnder(planet, rock, had.node) - had.radius) <= 0.004) return had;
    const under = new Under(planet.lod), found = under.find(_dir.copy(rock.up)), { node } = under, geometry = node?.mesh.geometry;
    const own = { biome, node, tile: geometry?.id, version: geometry?.attributes.aLodMorph.version, radius: found ? groundUnder(planet, rock, node) : 0, heap: null };
    if (found) own.heap = yield* heapSteps(planet, rock, biome, under);
    this.raised.set(rock, own); return own;
  }

  *making(planet, rock, biome, about) {
    const { heap, node, tile, version, radius } = yield* this.raise(planet, rock, biome);
    // (what it runs into has to be known before it can be laid)
    if (heap) for (const [other, its] of about) yield* this.raise(planet, other, its);
    const laid = heap && (yield* joinSteps(heap, about.map(([other]) => this.raised.get(other)?.heap).filter(Boolean)));
    const entry = { mesh: null, slot: -1, node, tile, version, moved: false, stale: false, apart: false, again: performance.now() + 400, radius, among: laid?.met ?? [], gave: laid?.gave ?? [] };
    const lists = laid && (yield* laySteps(laid)), column = lists?.index.length ? new Float32Array(FOOT_ROWS * 4) : null;
    if (column) yield* lieSteps(laid, column, 0, 4);
    // (what it was laid on may have gone while it was being made)
    if (node && !(node.mesh?.visible && node.mesh.geometry.id === tile)) return;
    // The new one takes the slot of the one before it, all in this one frame.
    const before = this.held.get(rock), slot = column && before ? before.slot : -1;
    if (before) this.drop(rock, slot < 0 ? before : { ...before, slot: -1 });
    if (column) {
      entry.mesh = this.meshOf(planet, laid, lists);
      entry.slot = slot < 0 ? this.claim(rock) : slot;
      if (entry.slot >= 0) {
        const { data } = this.table.image; for (let row = 0; row < FOOT_ROWS; row++) data.set(column.subarray(row * 4, row * 4 + 4), (row * FOOT_SLOTS + entry.slot) * 4);
        this.table.needsUpdate = true;
      }
      const lot = laid.kind.bed ? barHeaps : turfHeaps; lot.held.set(rock, laid.kind.bed ? laid : turfOf(laid)); lot.version++;
    }
    this.held.set(rock, entry);
    // A heap that came after those it runs into: they are to be laid again, as far as they do not know of it.
    for (const { rock: other } of entry.among) { const its = this.held.get(other); if (its && !its.among.some((one) => one.rock === rock)) its.apart = true; }
    // And those that left the ground to it as it was before: it may have come to less since, or to nothing.
    for (const its of this.held.values()) if (its.gave.some((one) => one.rock === rock && one !== heap)) its.apart = true;
  }

  meshOf(planet, heap, lists) {
    const mesh = new THREE.Mesh(geometryOf(lists), planet.terrainMaterial);
    mesh.name = 'ground heap';
    mesh.position.copy(heap.foot);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    // Before the ground that it covers, which is as dear to shade. (where that goes by depth first it goes with it, and either is shaded once)
    if (!planet.terrainMaterial.userData.wgslWorld.depthFirst) mesh.renderOrder = -1;
    mesh.userData.lodMorph = 0;
    planet.group.add(mesh);
    return mesh;
  }
}
