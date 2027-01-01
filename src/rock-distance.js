// The stones beyond the walker's own as the scene holds them: one instanced
// mesh for each scan, in its simplest form, filled a square of country at a
// time from what the worker works out (rock-horizon.js). What grows and lies on
// a beach is kept here as well, all of it: a thing of that sort has several
// meshes for one list, and each draws those as far off as it is for. Which of them stand,
// near by and at the far edge, the shader tells from where the eye is
// (rock-wgsl.js), so nothing has to be touched here as it moves.
import * as THREE from 'three';
import { excludedRoot, fieldFootprints } from './vegetation/plant-footprints.js';

const BLOCK = 4;               // instances are handed out in runs of this many: a square has but a few of each scan
const FIRST = 1024;            // runs a scan begins with
const NEAR = 16;               // runs between two changes that go to the card with them, in one piece
const REBASE = 24000;          // metres from the origin of the instances
const APPLY_MS = 0.6;
const _v = new THREE.Vector3(), _centre = new THREE.Vector3();

/**
 * The simplest mesh of a scan, for the stones too small on the screen to have a
 * shadow in the shadow map: only the vertices it uses, and with them a ring
 * the shader lays on the ground as the shadow (rock-wgsl.js stoneShadow). Each
 * vertex of the ring has half the stone's box, its middle and its own angle.
 */
export function farForm(geometry, ring = 10) {
  const { position, normal, uv, color } = geometry.attributes, from = geometry.index, total = from?.count ?? position.count;
  const kept = new Map(), index = [];
  for (let i = 0; i < total; i++) {
    const v = from ? from.getX(i) : i;
    if (!kept.has(v)) kept.set(v, kept.size);
    index.push(kept.get(v));
  }
  const n = kept.size, box = new THREE.Box3(), out = new THREE.BufferGeometry();
  const copy = (source) => {
    const list = new Float32Array((n + ring) * source.itemSize);
    for (const [v, i] of kept) for (let k = 0; k < source.itemSize; k++) list[i * source.itemSize + k] = source.getComponent(v, k);
    return new THREE.BufferAttribute(list, source.itemSize);
  };
  const places = copy(position), normals = copy(normal), charts = copy(uv);
  for (let i = 0; i < n; i++) box.expandByPoint(_v.fromBufferAttribute(places, i));
  const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5), middle = box.getCenter(new THREE.Vector3());
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  for (let i = 0; i < ring; i++) {
    places.setXYZ(n + i, half.x, half.y, half.z);
    normals.setXYZ(n + i, middle.x, middle.y, middle.z);
    charts.setXY(n + i, -100, i / ring * 2 * Math.PI);
    if (i > 1) index.push(n, n + i - 1, n + i);
  }
  out.setAttribute('position', places);
  out.setAttribute('normal', normals);
  if (color) out.setAttribute('color', copy(color));
  out.setAttribute('uv', charts);
  out.setIndex(index);
  sphere.radius += 6 * half.y;
  out.boundingSphere = sphere;
  out.userData.stone = n;       // (what comes after these vertices is no part of the stone)
  return out;
}

// The instances of one scan. An empty one has nothing in its last lane, which
// the visibility pass takes for a place where nothing stands.
class Bank {
  constructor({ id, footprint }) {
    this.id = id;
    this.footprint = footprint;
    this.lanes = new Float32Array(FIRST * BLOCK * 16);
    this.tints = new Float32Array(FIRST * BLOCK * 3);
    this.high = 0;               // blocks ever used
    this.free = [];
    this.touched = new Set();
    this.asset = null;
    this.meshes = [];
  }
  get mesh() { return this.meshes[0] ?? null; }
  get blocks() { return this.lanes.length / (16 * BLOCK); }
  take() {
    if (this.free.length) return this.free.pop();
    if (this.high === this.blocks) {
      const grown = (list) => { const wide = new list.constructor(list.length * 2); wide.set(list); return wide; };
      this.lanes = grown(this.lanes);
      this.tints = grown(this.tints);
      this.stale = true;
    }
    return this.high++;
  }
  release(block) {
    for (let i = 0; i < BLOCK; i++) this.lanes[(block * BLOCK + i) * 16 + 15] = 0;
    this.free.push(block);
    this.touched.add(block);
  }
}

export class FarStones {
  constructor() {
    this.planet = null;
    this.banks = [];
    this.squares = new Map();    // key: how many stones, and the blocks they lie in, [bank, block, bank, block, ...]
    this.batches = [];
    this.origin = null;
    this.count = 0;
    this.left = Infinity;        // squares the worker had still to work out when it last wrote
    this.near = this.at = null;  // how near to the eye, where it was then, the first gap was in each lattice of a beach
  }

  /** `assets`: the scans, in the order of the numbers the worker calls them by. */
  begin(planet, assets) {
    this.clear();
    this.planet = planet;
    this.banks = assets.map((asset) => new Bank(asset));
  }

  clear() {
    for (const bank of this.banks) this.drop(bank);
    this.planet = null;
    this.banks = [];
    this.squares.clear();
    this.batches.length = 0;
    this.origin = null;
    this.count = 0;
    this.left = Infinity;
    this.near = this.at = null;
  }

  drop(bank) {
    for (const mesh of bank.meshes.splice(0)) { mesh.parent?.remove(mesh); mesh.dispose(); }
  }

  /** The meshes of a scan are here. What stands of it comes in from `now`. */
  publish(asset, now) {
    const bank = this.banks.find(({ id }) => id === asset.id);
    if (!bank) return;
    bank.asset = asset;
    for (let i = 1; i < bank.high * BLOCK * 3; i += 3) bank.tints[i] = now;
    bank.stale = true;
  }

  /** From the worker. `done` is called when the scene has taken all of it in. */
  receive(batch, done) { this.batches.push({ batch, done, square: 0, first: 0 }); }

  update(camLocal, now) {
    if (!this.planet) return;
    const until = performance.now() + APPLY_MS;
    while (this.batches.length) {
      const work = this.batches[0], { batch } = work;
      if (!work.square) for (const key of batch.dropped) this.remove(key);
      while (work.square < batch.keys.length) {
        const count = batch.counts[work.square], key = batch.keys[work.square];
        // (what is sent again, in other colours, has been standing there)
        const since = this.squares.get(key)?.since ?? now;
        this.remove(key);
        if (count) this.add(key, batch, work.first, count, since);
        work.first += count;
        work.square++;
        if (performance.now() >= until) break;
      }
      if (work.square < batch.keys.length) break;
      this.batches.shift();
      this.left = batch.left;
      this.near = batch.near;
      this.at = batch.at;
      work.done?.();
      if (performance.now() >= until) break;
    }
    if (this.origin && this.origin.distanceToSquared(camLocal) > REBASE ** 2) this.rebase(camLocal);
    this.publishInstances();
  }

  add(key, { origin, kinds, lanes, tints }, first, count, now) {
    this.origin ??= new THREE.Vector3().fromArray(origin);
    const dx = origin[0] - this.origin.x, dy = origin[1] - this.origin.y, dz = origin[2] - this.origin.z;
    // camps, pads and buildings keep their ground clear
    _centre.set(lanes[first * 16 + 12], lanes[first * 16 + 13], lanes[first * 16 + 14]).add(_v.fromArray(origin));
    const cover = { planet: this.planet, radius: 800, origin: _centre, revision: 0 };
    fieldFootprints(cover);
    const held = { blocks: [], count: 0, since: now }, open = new Map();
    for (let i = first; i < first + count; i++) {
      const kind = kinds[i], bank = this.banks[kind], from = i * 16;
      if (cover.boxCount) {
        const wide = Math.hypot(lanes[from], lanes[from + 1], lanes[from + 2]) * bank.footprint;
        _v.set(lanes[from + 12] + origin[0], lanes[from + 13] + origin[1], lanes[from + 14] + origin[2]).sub(_centre);
        if (excludedRoot(cover.boxData, cover.boxCount, _v, wide + 1.5)) continue;
      }
      let at = open.get(kind);
      if (!at || at.used === BLOCK) {
        open.set(kind, at = { block: bank.take(), used: 0 });
        held.blocks.push(kind, at.block);
        bank.touched.add(at.block);
      }
      const slot = at.block * BLOCK + at.used++, to = slot * 16;
      for (let k = 0; k < 16; k++) bank.lanes[to + k] = lanes[from + k];
      bank.lanes[to + 12] = lanes[from + 12] + dx;
      bank.lanes[to + 13] = lanes[from + 13] + dy;
      bank.lanes[to + 14] = lanes[from + 14] + dz;
      held.count++;
      bank.tints[slot * 3] = tints[i * 3];
      bank.tints[slot * 3 + 1] = now;
      bank.tints[slot * 3 + 2] = tints[i * 3 + 2];
    }
    if (held.count) this.squares.set(key, held);
    this.count += held.count;
  }

  remove(key) {
    const held = this.squares.get(key);
    if (!held) return;
    const { blocks } = held;
    for (let i = 0; i < blocks.length; i += 2) this.banks[blocks[i]].release(blocks[i + 1]);
    this.count -= held.count;
    this.squares.delete(key);
  }

  // Keep the instances near their origin: their places are in single precision.
  rebase(to) {
    const dx = this.origin.x - to.x, dy = this.origin.y - to.y, dz = this.origin.z - to.z;
    this.origin.copy(to);
    for (const bank of this.banks) {
      for (let i = 0; i < bank.high * BLOCK * 16; i += 16) {
        bank.lanes[i + 12] += dx;
        bank.lanes[i + 13] += dy;
        bank.lanes[i + 14] += dz;
      }
      for (let i = 0; i < bank.high; i++) bank.touched.add(i);
      for (const mesh of bank.meshes) mesh.position.copy(this.origin);
    }
  }

  publishInstances() {
    for (const bank of this.banks) {
      if (!bank.asset?.fades || !bank.high) continue;
      if (bank.stale || !bank.mesh) this.dress(bank);
      const { mesh } = bank;
      for (const one of bank.meshes) one.count = bank.high * BLOCK;
      if (!bank.touched.size) continue;
      const blocks = [...bank.touched].sort((a, b) => a - b);
      bank.touched.clear();
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor]) {
        const run = BLOCK * attribute.itemSize;
        attribute.clearUpdateRanges();
        for (let i = 0; i < blocks.length;) {
          let last = i;
          while (last + 1 < blocks.length && blocks[last + 1] - blocks[last] <= NEAR) last++;
          attribute.addUpdateRange(blocks[i] * run, (blocks[last] - blocks[i] + 1) * run);
          i = last + 1;
        }
        attribute.needsUpdate = true;
      }
    }
  }

  dress(bank) {
    this.drop(bank);
    const { asset } = bank, list = (values, size) => new THREE.InstancedBufferAttribute(values, size).setUsage(THREE.DynamicDrawUsage);
    const matrices = list(bank.lanes, 16), tints = list(bank.tints, 3);
    // (the forms of a thing of the shore: vegetation/shore-field.js)
    const forms = asset.forms ?? [{ geometry: asset.geometries.at(-1), material: asset.material, kind: 'stone' }];
    bank.meshes = forms.map(({ geometry, material, kind, range, shadow = false }, level) => {
      const mesh = new THREE.InstancedMesh(geometry, material, 1);
      mesh.name = asset.forms ? `${asset.id}:${level}` : `rock:${asset.id}:far`;
      mesh.instanceMatrix = matrices;
      mesh.instanceColor = tints;
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.userData.vegetationKind = kind;
      if (range) mesh.userData.lodRange = range;
      mesh.position.copy(this.origin);
      this.planet.group.add(mesh);
      return mesh;
    });
    bank.stale = false;
    bank.touched.clear();
  }
}
