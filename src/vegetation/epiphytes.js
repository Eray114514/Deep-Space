// What grows on the trees: the great nests and the polypody that sit on their bark,
// and the climbers that go up it. The plant field draws them (src/plant-field.js)
// as it draws whatever stands on the ground; here is only where each sits.
//
// A plant is set on the very skin of its tree: every mesh of a tree gives a cloud
// of places on its bark, and whatever grows there takes one, or, a climber, goes up
// from one to the next. All of it follows from the tree's own number, so a nest is
// still in its fork when one comes back.
import * as THREE from 'three';
import { mixBits } from './cell-grid.js';
import { groveAt } from './grove.js';
import { isConifer } from './tree-country.js';
import { TREE_LOD } from './tree-lod.js';
import { vegetationDisturbance } from './disturbance.js';
import { askSkin } from './skin.js';

const REACH = 64, KEEP = 80;            // metres from the eye: what is made, and what is not yet given up
const TOP = 9.5;                        // metres up a tree
const SPAN = 0.3;                       // metres of stem in one piece of a climber (tools/ground-plants/epiphyte-kinds.js)
const LOOK_MS = 400;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// A stream of numbers of one tree's own
const rolls = (seed) => { let n = 0; return () => mixBits((seed + Math.imul(++n, 0x9e3779b9)) >>> 0) / 4294967296; };
const numberOf = (text) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return mixBits(h >>> 0); };

// Places on the bark of a mesh (skin.js), once a thread has found them: until then nothing
const clouds = new WeakMap();
function barkCloud(geometry, scan = false) {
  const cloud = clouds.get(geometry); if (cloud !== undefined) return cloud;
  clouds.set(geometry, null); askSkin(geometry, 'cloud', { scan }).then((done) => clouds.set(geometry, done)); return null;
}

const pieceOf = (id, variant, at, x, y, z, size, stretch, shade, lean) => ({ kind: id, variant, at, x: x.clone().multiplyScalar(size), y: y.clone().multiplyScalar(size), z: z.clone().multiplyScalar(size * stretch), size, shade: [shade * (1 + lean), shade, shade * (1 - lean)] });
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _n = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _o = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const HANKS = [0.72, 1.15, 1.6, 1.76];  // how far down each hank of roots reaches (air_roots in tools/ground-plants/epiphyte-kinds.js)

/**
 * Everything on one tree, in metres of the tree's own axes: { kind, variant, at, x, y, z, shade, size }.
 * @param cloud  its bark (skin.js); wide, tall: metres to a unit of its mesh; lift: how its foot follows the slope
 * @param {{ rain: number, damp: number, wood: number, warm: number }} air
 */
export function epiphytesOf(cloud, { kind, radius, wide, tall, lift = () => 0, seed }, air) {
  const roll = rolls(seed), between = (a, b) => a + (b - a) * roll(), list = []; if (!cloud.count || radius < 0.07) return list;
  const place = (i) => ({ i, p: new THREE.Vector3(cloud.at[3 * i] * wide, cloud.at[3 * i + 1] * tall, cloud.at[3 * i + 2] * wide), n: new THREE.Vector3(cloud.face[3 * i] / wide, cloud.face[3 * i + 1] / tall, cloud.face[3 * i + 2] / wide).normalize() });
  const near = (p, reach) => { let best = reach * reach, k = -1; for (let i = 0; i < cloud.count; i++) { const dx = cloud.at[3 * i] * wide - p.x, dy = cloud.at[3 * i + 1] * tall - p.y, dz = cloud.at[3 * i + 2] * wide - p.z, d = dx * dx + dy * dy + dz * dz; if (d < best) { best = d; k = i; } } return k < 0 ? null : place(k); };
  const spot = (fits, tries = 40) => { for (let t = 0; t < tries; t++) { const s = place(Math.floor(roll() * cloud.count)); if (fits(s)) return s; } return null; };
  const put = (id, variant, at, y, z, size, stretch = 1, shade = between(0.84, 1.14), lean = between(-0.08, 0.08)) => {
    z = z.clone().addScaledVector(y, -z.dot(y)); if (z.lengthSq() < 1e-6) return; z.normalize(); const x = _x.crossVectors(y, z), p = at.clone(); p.y += lift(p.x, p.z, p.y);
    list.push(pieceOf(id, variant, p, x, y, z, size, stretch, shade, lean));
  };
  const girth = smooth(0.1, 0.34, radius), needles = isConifer(kind), jungle = air.rain, bare = kind === 'bamboo' || kind === 'treefern' || kind === 'acacia';
  const temperate = (1 - smooth(0.1, 0.7, jungle)) * air.damp * air.warm * smooth(0.1, 0.45, air.wood); if (bare) return list;

  // A stem up the bark, a piece at the end of another, wandering, thinner as it goes
  const climb = (id, start, height, size, variants) => {
    let { p, n } = start, turn = between(-0.5, 0.5), long = 0; p = p.clone(); const step = SPAN * size * 0.96;
    for (let k = 0; k < 60; k++) {
      const share = long / height; if (share >= 1) break;
      turn = Math.max(-0.75, Math.min(0.75, turn * 0.86 + between(-0.42, 0.42)));
      // (where it still goes along the back of a root, on toward the stem)
      const up = _y.copy(UP).addScaledVector(_z.set(-p.x, 0, -p.z).normalize(), 0.35 * Math.max(0, n.y)), way = up.addScaledVector(n, -up.dot(n)).normalize().applyAxisAngle(n, turn).clone();
      const next = near(_p.copy(p).addScaledVector(way, step), 0.42); if (!next) break;
      const q = p.clone().addScaledVector(way, step), off = _o.copy(q).sub(next.p).dot(next.n); if (Math.abs(off) > 0.3) break; q.addScaledVector(next.n, -off);
      const m = n.clone().add(next.n).normalize(), along = q.clone().sub(p), d = along.length(); if (d < 0.3 * step || next.n.y < -0.55) break;
      const young = share > 0.86 || size < 0.75; put(id, young ? variants.young : variants.old[Math.floor(roll() * variants.old.length)], p.clone().add(q).multiplyScalar(0.5), m, along, size * (1 - 0.34 * share), d / (SPAN * size * (1 - 0.34 * share)));
      // a side stem now and then
      if (k > 1 && k % 4 === 3 && roll() < 0.4 && list.length < 160) branches.push([{ p: q.clone(), n: next.n.clone() }, height * between(0.2, 0.5) * (1 - share), size * 0.8]);
      p = q; n = next.n; long += d;
    }
  };
  let branches = [];
  const climber = (id, stems, height, size, variants) => {
    const foot = (s) => s.p.y < 0.45 && s.p.y > 0.02 && s.n.y < 0.75 && Math.hypot(s.p.x, s.p.z) < 2.6 * radius + 0.1, first = spot(foot, 120); if (!first) return;
    const heading = Math.atan2(first.p.z, first.p.x);
    for (let s = 0; s < stems; s++) {
      // (they come up beside each other, on the side that suits them)
      const at = s ? spot((c) => foot(c) && Math.cos(Math.atan2(c.p.z, c.p.x) - heading) > 0.25, 60) : first; if (!at) continue;
      branches = []; climb(id, at, height * between(0.45, 1), size * between(0.85, 1.15), variants); for (const b of branches.slice(0, 4)) climb(id, ...b, variants);
    }
  };
  const nests = [];
  const nest = () => {
    const s = spot(({ p, n }) => p.y > 1.15 && p.y < TOP - 1 && n.y > -0.25 && !nests.some((o) => o.p.distanceTo(p) < 1), 60); if (!s) return; nests.push(s);
    const flat = Math.hypot(s.n.x, s.n.z), out = flat > 0.25 ? new THREE.Vector3(s.n.x / flat, 0, s.n.z / flat) : new THREE.Vector3(Math.cos(6.283 * roll()), 0, Math.sin(6.283 * roll())).normalize(), size = between(0.55, 1.2) * (0.8 + 0.2 * girth);
    const tilt = between(0.12, 0.4) * smooth(0.2, 0.8, flat), y = UP.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(out, Math.sin(tilt)); put('nest_fern', Math.floor(roll() * 4), s.p.clone().addScaledVector(s.n, 0.05 * size), y, out, size);
  };
  const colony = (low, high, many) => {
    const s = spot(({ p, n }) => p.y > low && p.y < high && n.y > -0.15, 60); if (!s) return;
    for (let k = 0; k < many; k++) {
      const at = k ? near(_p.copy(s.p).add(_o.set(between(-0.3, 0.3), between(-0.4, 0.4), between(-0.3, 0.3))), 0.4) : s; if (!at) continue; const a = 6.283 * roll();
      put('polypody', Math.floor(roll() * 4), at.p.clone().addScaledVector(at.n, -0.004), at.n.clone().multiplyScalar(0.8).addScaledVector(UP, 0.5).normalize(), new THREE.Vector3(Math.cos(a), 0.2, Math.sin(a)), between(0.65, 1.3));
    }
  };
  if (jungle > 0.05) {
    if (roll() < 0.5 * jungle * (0.35 + 0.65 * girth)) climber('shingle_plant', 1 + Math.floor(roll() * (1 + 3.6 * girth)), between(1.6, 7.5), between(0.8, 1.35), { young: 2, old: [0, 1, 3] });
    if (kind !== 'palm') { const many = 2.3 * jungle * girth * roll() * (0.6 + 0.8 * roll()); for (let k = 0; k < Math.floor(many + roll()); k++) nest(); }
    for (let k = 0, many = Math.floor(jungle * (0.4 + 2.2 * girth) * roll() + 0.3); k < many; k++) colony(0.3, 6.5, 1 + Math.floor(4 * roll()));
    // Roots let down through the air: from under the nests, and from limbs. The longest that ends over the ground.
    const hang = ({ p, n }, off) => {
      const size = between(0.8, 1.2), room = p.y - between(0.5, 1.7); let v = HANKS.length - 1; while (v >= 0 && HANKS[v] * size > room) v--; if (v < 0) return; if (v && roll() < 0.3) v--;
      const flat = Math.hypot(n.x, n.z), a = 6.283 * roll(), out = flat > 0.25 ? new THREE.Vector3(n.x / flat, 0, n.z / flat) : new THREE.Vector3(Math.cos(a), 0, Math.sin(a)); put('air_roots', v, p.clone().addScaledVector(out, off), DOWN.clone(), out, size);
    };
    for (const s of nests) if (roll() < 0.75) hang(s, 0.07);
    for (let k = 0, many = Math.floor(jungle * girth * between(0, 4.5) + 0.4); k < many; k++) { const s = spot(({ p, n }) => p.y > 1.9 && p.y < TOP && n.y < -0.4, 50); if (s) hang(s, -0.02); }
  }
  if (temperate > 0.05) {
    if (roll() < 0.3 * temperate * (needles ? 0.35 : 1) * (0.3 + 0.7 * girth)) climber('ivy', 2 + Math.floor(roll() * (1 + 5 * girth)), between(1.2, 7) * (0.6 + 0.4 * girth), between(0.8, 1.2), { young: 2, old: [0, 1, 1, 3] });
    if (!needles && roll() < 0.55 * temperate * girth) for (let k = 0, many = 1 + Math.floor(3 * roll()); k < many; k++) colony(0.08, 4.5, 1 + Math.floor(4 * roll()));
  }
  return list;
}

/**
 * What grows on a stone or on a log: colonies of polypody along its back, a nest here and there where it is warm.
 * @param cloud  its skin; scale: metres to a unit along each axis; up: the world's, in its own axes; moss: how much it has, 0 to 1
 */
export function ridersOf(cloud, { scale: [a, b, c], up, moss, log, seed }, air) {
  const roll = rolls(seed), between = (from, to) => from + (to - from) * roll(), list = [], skin = cloud.area * (a * b * c) ** (2 / 3); if (!cloud.count) return list;
  const place = (i) => ({ p: new THREE.Vector3(cloud.at[3 * i] * a, cloud.at[3 * i + 1] * b, cloud.at[3 * i + 2] * c), n: new THREE.Vector3(cloud.face[3 * i] / a, cloud.face[3 * i + 1] / b, cloud.face[3 * i + 2] / c).normalize() });
  const wants = air.damp * air.warm * smooth(0.15, 0.6, moss) * (0.25 + 0.75 * smooth(0.1, 0.5, air.wood)) * smooth(0.5, 3, skin), many = Math.min(9, wants * (log ? 0.55 : 0.28) * skin * between(0, 1.3)), low = up.y > 0 ? 0.12 : -Infinity;
  for (let k = 0; k < Math.floor(many + roll()); k++) {
    let s = null; for (let t = 0; t < 40 && !s; t++) { const o = place(Math.floor(roll() * cloud.count)); if (o.n.dot(up) > 0.45 && o.p.dot(up) > low) s = o; } if (!s) break;
    const put = (id, { p, n }, size, stand) => { const y = n.clone().multiplyScalar(1 - stand).addScaledVector(up, stand).normalize(), t = 6.283 * roll(), z = new THREE.Vector3(Math.cos(t), 0.3, Math.sin(t)); z.addScaledVector(y, -z.dot(y)).normalize(); list.push(pieceOf(id, Math.floor(roll() * 4), p.clone().addScaledVector(n, -0.006), new THREE.Vector3().crossVectors(y, z), y, z, size, 1, between(0.84, 1.14), between(-0.08, 0.08))); };
    if (roll() < 0.3 * air.rain) { put('nest_fern', s, between(0.4, 0.8), 0.8); continue; }
    for (let j = 0, n = 1 + Math.floor(3.6 * roll()); j < n; j++) {
      // (its neighbours are the nearest places to where they would be)
      let best = 0.3, at = j ? null : s; if (j) { const x = s.p.x + between(-0.35, 0.35), y = s.p.y + between(-0.15, 0.15), z = s.p.z + between(-0.35, 0.35); for (let i = 0; i < cloud.count; i++) { const d = Math.hypot(cloud.at[3 * i] * a - x, cloud.at[3 * i + 1] * b - y, cloud.at[3 * i + 2] * c - z); if (d < best) { best = d; at = place(i); } } }
      if (at && at.n.dot(up) > 0.1) put('polypody', at, between(0.6, 1.25), 0.35);
    }
  }
  return list;
}

export class Epiphytes {
  /** kinds: those of the plant field that sit on trees, by their id */
  constructor(planet, kinds, amount = 1) { this.planet = planet; this.kinds = kinds; this.cells = new Map(); this.queue = []; this.lookedAt = 0; this.amount = amount; this.moving = new Set(); }

  /** Makes what is missing about the eye, for so many milliseconds; true if anything changed. */
  update(eye, now, budget = 0.8) {
    const grove = groveAt(this.planet); if (!grove) return false; let changed = false;
    if (now - this.lookedAt > LOOK_MS || grove.version !== this.version) {
      this.lookedAt = now; this.version = grove.version; const queue = this.queue = [];
      for (const t of grove.trees) { if (!t.id || !t.entry?.geometries?.near) continue; const away = t.root.distanceTo(eye), had = this.cells.get(t.id); if (had) { had.tree = t; continue; } if (away < REACH) queue.push([away, t]); }
      for (const rock of [...grove.logs, ...grove.stones]) {
        const { asset, root } = rock; if (!asset.geometries?.[0] || asset.flat) continue; const id = rock.riderKey ??= `${asset.id}/${root.x.toFixed(1)}/${root.y.toFixed(1)}/${root.z.toFixed(1)}`;
        const away = root.distanceTo(eye); if (!this.cells.has(id) && away < 0.7 * REACH) queue.push([away, { id, root, rock, up: rock.up }]);
      }
      queue.sort((a, b) => b[0] - a[0]);
      for (const [id, { centre }] of this.cells) if (centre.distanceTo(eye) > KEEP) { this.cells.delete(id); changed = true; }
    }
    const until = performance.now() + budget;
    while (this.queue.length) {
      const [away, t] = this.queue.pop(), cloud = barkCloud(t.rock ? t.rock.asset.geometries[0] : t.entry.geometries.near, Boolean(t.rock)); if (!cloud) continue;
      const plants = t.rock ? this.buildOn(t, cloud) : this.build(t, cloud); if (away < 40) plants.born = now; this.cells.set(t.id, plants); changed ||= plants.count > 0;
      if (performance.now() > until) break;
    }
    return this.follow() || changed;
  }

  airAt(root) {
    const p = this.planet, dir = _n.copy(root).normalize(), h = p.height(dir, p.fullMaxFreq), moist = p.landMoisture(dir), t = p.landT(h);
    return { rain: smooth(0.12, 0.8, p.rainforestAt?.(dir, h, moist) ?? 0), damp: smooth(-0.02, 0.32, moist), wood: p.woodlandCover(dir, t, moist, p.fullMaxFreq), warm: (1 - smooth(0.4, 0.52, t)) * (1 - smooth(0.05, 0.3, p.snowWeightAt(dir, h))) };
  }

  build(t, cloud) {
    const none = { count: 0, centre: t.root.clone(), tree: t }; if (!(this.amount > 0)) return none;
    const up = t.up, X = new THREE.Vector3(Math.abs(up.y) > 0.93 ? 1 : 0, Math.abs(up.y) > 0.93 ? 0 : 1, 0).cross(up).normalize().applyAxisAngle(up, -t.yaw), Z = new THREE.Vector3().crossVectors(X, up); let climb = [0, 0];
    if (t.slope) {
      const [[a, b], [c, d], [e, f]] = t.slope, n = _n.set(c * f - e * d, e * b - a * f, a * d - c * b), level = n.dot(up), most = (v) => Math.min(TREE_LOD.climb, Math.max(-TREE_LOD.climb, v)); climb = [most(-n.dot(X) / level), most(-n.dot(Z) / level)];
    }
    // (as footLift in farflora-wgsl.js)
    const lift = (x, z, y) => (climb[0] * x + climb[1] * z) * (1 - smooth(0, 2.4, y - 0.25));
    let list = epiphytesOf(cloud, { kind: t.entry.kind, radius: t.radius, wide: t.width, tall: t.height, lift, seed: (numberOf(t.id) ^ this.planet.intSeed) >>> 0 }, this.airAt(t.root)).filter((each) => this.kinds.has(each.kind));
    if (this.amount < 1) list = list.filter((each, k) => each.kind !== 'polypody' || mixBits(k + 1) / 4294967296 < this.amount);
    return list.length ? this.lay(t, list, [X, up, Z], t.root, 3) : none;
  }

  // On a stone or a log, in its own axes
  buildOn(t, cloud) {
    const { rock: r } = t, none = { count: 0, centre: t.root.clone(), tree: t }; if (!(this.amount > 0)) return none;
    const s = r.renderScale ?? 1, axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((v) => new THREE.Vector3(...v).applyQuaternion(r.quaternion)), moss = Math.floor(r.cover / 64) % 64 / 63 * (1 - Math.floor(r.cover / 4096) / 63), seed = (numberOf(t.id) ^ this.planet.intSeed) >>> 0;
    const list = ridersOf(cloud, { scale: [r.scale * s, r.tall * s, r.scale * s], up: new THREE.Vector3(...axes.map((v) => v.dot(r.up))), moss: r.asset.moss ? Math.max(0.6, moss) : moss, log: r.asset.wood, seed }, this.airAt(t.root)).filter((each) => this.kinds.has(each.kind));
    return list.length ? this.lay(t, list, axes, r.root.clone().addScaledVector(r.up, r.renderLift ?? 0), 0.5) : none;
  }

  // A list of them as the plant field takes it: sorted by kind, in the planet's metres
  lay(t, list, [X, Y, Z], foot, middle) {
    const { up } = t; list.sort((a, b) => this.kinds.get(a.kind).index - this.kinds.get(b.kind).index);
    const count = list.length, plants = { count, born: 0, onTree: true, tree: t, centre: t.root.clone().addScaledVector(up, middle), reach: middle + 4, spans: [], root: new Float64Array(3 * count), axes: new Float32Array(9 * count), scale: new Float32Array(count), shade: new Float32Array(3 * count),
      kind: new Uint8Array(count), variant: new Uint8Array(count), exact: new Uint8Array(count).fill(1), far: new Uint8Array(count).fill(1) };
    list.forEach((each, i) => {
      const kind = this.kinds.get(each.kind), span = plants.spans.at(-1); if (span?.kind !== kind) plants.spans.push({ kind, from: i, to: i + 1, zone: Math.max(kind.close, kind.exact) + plants.reach, batches: null }); else span.to = i + 1;
      const at = _p.copy(foot).addScaledVector(X, each.at.x).addScaledVector(Y, each.at.y).addScaledVector(Z, each.at.z); plants.root.set([at.x, at.y, at.z], 3 * i);
      [each.x, each.y, each.z].forEach((v, k) => { const w = _o.set(0, 0, 0).addScaledVector(X, v.x).addScaledVector(Y, v.y).addScaledVector(Z, v.z); plants.axes.set([w.x, w.y, w.z], 9 * i + 3 * k); });
      plants.scale[i] = each.size; plants.shade.set(each.shade, 3 * i); plants.kind[i] = kind.index; plants.variant[i] = each.variant % kind.variants.length;
    });
    return plants;
  }

  // What sits on a tree goes with it when it is struck, and with the top of it when that breaks off
  follow() {
    const { trees } = vegetationDisturbance; if (!trees.bySeed.size && !this.moving.size) return false; let changed = false;
    for (const [id, plants] of this.cells) {
      if (!plants.count || plants.tree.rock) continue; const pose = trees.poseOf(id); if (!pose) { if (this.moving.delete(id)) { this.cells.delete(id); changed = true; } continue; }
      const still = pose.a.still > 0.5 && (!pose.b || pose.b.still > 0.5); if (still && plants.rests === pose.kind) continue; plants.rests = still ? pose.kind : null; this.moving.add(id); changed = true;
      const stood = plants.stood ??= { root: plants.root.slice(), axes: plants.axes.slice() }, { root: foot, up } = plants.tree; for (const span of plants.spans) span.batches = null;
      for (let i = 0; i < plants.count; i++) {
        _p.fromArray(stood.root, 3 * i).sub(foot); const rod = pose.b && _p.dot(up) > pose.broke ? pose.b : pose.a; _q.fromArray(rod.q); _p.sub(_o.fromArray(rod.origin)).applyQuaternion(_q).add(_o.fromArray(rod.p0)).add(foot).toArray(plants.root, 3 * i);
        for (let k = 0; k < 9; k += 3) _n.fromArray(stood.axes, 9 * i + k).applyQuaternion(_q).toArray(plants.axes, 9 * i + k);
      }
    }
    return changed;
  }
}
