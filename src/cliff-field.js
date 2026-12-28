// The walls of a planet's steep ground: scanned rock faces laid over one
// another wherever a hillside is too steep for soil (src/cliff-placement.js
// says where). They are standing from as far off as they can be made out, and
// at the edge of that distance they come out of the hillside, never by growing. (Nor
// by a dither: the eye that stays at such a distance would look at a sieve.)
//
// src/rock-field.js owns this: it finds the scans, shares its worker, and
// passes on what a walker or a ship asks of the rocks about them.
import * as THREE from 'three';
import { discover } from './vegetation/surface-cells.js';
import { publishScanBatch } from './vegetation/scan-batch.js';
import { WALL_TIERS, PIECE, buildWallCell } from './cliff-placement.js';
import { groundColour, bedrockColour } from './rock-cover.js';
import { landRockAt } from './landform/palette.js';
import { packSoil } from './rock-lanes.js';
import { webgpuPort } from './webgpu/registry.js';

const LEVELS = [3.4, 10, 30];                 // each level of detail serves out to this many times a piece's reach
const CAPACITY = [192, 640, 3072, 8192];      // pieces of one scan drawn at each
const SEEN = 62;                              // a piece is drawn out to this many times its reach
const SLICE = 0.6;                            // milliseconds a frame for sorting them, and for cells that have come in
const SETTLED = 700;                          // milliseconds a piece takes to come in when its cell arrives late
const TOUCH = 40;                             // metres round the camera where the walls can be touched
const BENEATH = 150;                          // and to each side of a ship where they are looked for under it
const STEP = 0.5;                             // a walker steps up this much without jumping

const _up = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _foot = new THREE.Vector3();
const _colour = new THREE.Color();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class CliffField {
  constructor(reach = 1) {
    this.coarseWalls = reach <= 0.65;
    this.tiers = WALL_TIERS.map((tier) => ({ ...tier, radius: tier.radius * reach, cells: new Map(), queue: [], pending: new Map(), wanted: new Set(), centre: null }));
    this.origin = new THREE.Vector3();
    this.assigned = new THREE.Vector3(Infinity, 0, 0);
    this.near = [];
    this.meshes = [];
    this.scans = [];
    this.arrivals = [];
    this.stale = [];
    this.looks = new Map();
    this.round = null;
    this.count = 0;
  }

  // `scans`: { id, about: { size }, longest, mean, beds }. `load(id)` brings the model of one.
  begin(planet, scans, load) {
    this.clear();
    this.planet = planet;
    this.scans = scans;
    this.load = load;
  }

  clear() {
    for (const mesh of this.meshes) { mesh.parent?.remove(mesh); mesh.dispose(); }
    this.meshes = [];
    this.scans = [];
    this.near = [];
    this.arrivals.length = this.stale.length = 0;
    this.looks.clear();
    this.round = null;
    this.planet = null;
    this.asked = false;
    this.count = 0;
    this.origin.set(0, 0, 0);
    this.assigned.set(Infinity, 0, 0);
    for (const tier of this.tiers) { tier.cells.clear(); tier.pending.clear(); tier.wanted.clear(); tier.queue.length = 0; tier.centre = null; }
  }

  // The worker is gone: whatever it had is to be done again.
  recall() {
    this.arrivals.length = 0;
    for (const tier of this.tiers) { tier.pending.clear(); tier.centre = null; }
  }

  schedule(up) {
    const { R } = this.planet;
    for (const tier of this.tiers) {
      if (tier.centre && tier.centre.distanceToSquared(up) * R ** 2 < (tier.cell * 0.5) ** 2) continue;
      (tier.centre ??= new THREE.Vector3()).copy(up);
      tier.queue.length = 0;
      tier.wanted.clear();
      for (const cell of discover(up, this.planet, tier.cell, tier.radius + tier.cell * 0.5)) {
        tier.wanted.add(cell.key);
        if (!tier.cells.has(cell.key) && !tier.pending.has(cell.key)) tier.queue.push(cell);
      }
      for (const key of tier.cells.keys()) if (!tier.wanted.has(key)) { tier.cells.delete(key); this.dirty = true; }
    }
  }

  // The next cells to be laid, a list for each tier: the nearest first, and
  // the largest pieces before the smaller ones that lie among them.
  take(most) {
    return this.tiers.map((tier, i) => {
      const cells = most > 0 ? tier.queue.splice(0, Math.max(0, i ? most : Math.ceil(most * 0.6))) : [];
      most -= cells.length;
      for (const cell of cells) tier.pending.set(cell.key, cell);
      return cells;
    });
  }

  get waiting() { return this.tiers.some((tier) => tier.queue.length); }

  accept(batch) {
    for (const [i, cells] of batch.entries()) for (const { key, pieces } of cells) this.arrivals.push({ tier: this.tiers[i], key, pieces });
  }

  // Their colours are the render thread's to find, so they wait their turn.
  unpack() {
    const until = performance.now() + SLICE;
    while ((this.arrivals.length || this.stale.length) && performance.now() < until) {
      if (this.arrivals.length) {
        const { tier, key, pieces } = this.arrivals.shift();
        if (tier.pending.delete(key) && tier.wanted.has(key)) this.keep(tier, key, pieces);
      } else {
        this.colour(this.stale.pop());
        this.dirty = true;
      }
    }
  }

  // Without a worker, one cell at a time.
  build() {
    const tier = this.tiers.find((t) => t.queue.length);
    if (!tier) return false;
    const cell = tier.queue.shift();
    this.keep(tier, cell.key, Float64Array.from(buildWallCell(this.planet, this.scans, tier, cell)));
    return true;
  }

  matchGround() {
    this.looks.clear();
    this.stale = this.tiers.flatMap((tier) => [...tier.cells.values()].filter((cell) => cell.count));
  }

  keep(tier, key, data) {
    const count = data.length / PIECE.stride;
    const cell = { data, count, born: performance.now(), level: new Uint8Array(count).fill(3), lift: new Float32Array(count).fill(NaN),
      hits: [], colour: new Float32Array(count * 3), soil: new Float64Array(count) };
    // WebGL lights a mirrored instance from behind
    if (!webgpuPort('rock')) for (let o = 0; o < data.length; o += PIECE.stride) {
      _v.set(data[o + 4], data[o + 5], data[o + 6]).cross(_w.set(data[o + 7], data[o + 8], data[o + 9]));
      if (_v.dot(_w.set(data[o + 10], data[o + 11], data[o + 12])) < 0) for (let r = 4; r < 7; r++) data[o + r] *= -1;
    }
    this.colour(cell);
    tier.cells.set(key, cell);
    if (!count) return;
    this.dirty = true;
    if (!this.asked) { this.asked = true; this.fetch(); }
  }

  colour(cell) {
    const { data, count } = cell;
    for (let k = 0; k < count; k++) {
      const o = k * PIECE.stride, scan = this.scans[data[o]], look = this.look(data[o + 1], data[o + 2], data[o + 3], data[o + PIECE.height]);
      cell.soil[k] = look.soil;
      const shade = 0.9 + 0.2 * data[o + PIECE.own];
      // (each by its own height up the wall: one block of country has a dozen beds in it)
      const rock = this.planet.landform ? landRockAt(this.planet, _up.set(data[o + 1], data[o + 2], data[o + 3]).normalize(), data[o + PIECE.height], _colour) : look.rock;
      cell.colour[k * 3] = shade * rock.r / scan.mean.r;
      cell.colour[k * 3 + 1] = shade * rock.g / scan.mean.g;
      cell.colour[k * 3 + 2] = shade * rock.b / scan.mean.b;
    }
  }

  // The colour of the soil its ledges hold, and of the bedrock hereabouts, as
  // the ground there is drawn. One look does for a block of country.
  look(x, y, z, height) {
    const { planet, looks } = this, side = Math.max(120, planet.R / 30000), block = (v) => Math.floor(v / side) + 32768;
    const key = (block(x) * 65536 + block(y)) * 65536 + block(z);
    let look = looks.get(key);
    if (!look) {
      if (looks.size > 8192) looks.clear();
      _up.set(x, y, z).normalize();
      look = { soil: packSoil(groundColour(planet, _up, height, planet.biomeAt(_up, height), _colour)), rock: bedrockColour(planet, _up, height, new THREE.Color()) };
      looks.set(key, look);
    }
    return look;
  }

  // Few places have walls, so the models are only sent for where there is one.
  fetch() {
    const { planet } = this;
    for (const scan of this.scans) {
      this.load(scan.id).then((model) => { if (model && this.planet === planet) this.publish(scan, model); });
    }
  }

  publish(scan, model) {
    Object.assign(scan, model);
    scan.fades = Boolean(scan.material.userData?.wgslWorld);
    scan.meshes = scan.geometries.map((geometry, level) => {
      const surface = this.coarseWalls && level > 0
        ? scan.geometries[Math.min(level + 1, scan.geometries.length - 1)] : geometry;
      const mesh = new THREE.InstancedMesh(surface, scan.material, CAPACITY[level]);
      mesh.name = `wall:${scan.id}:${level}`;
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = level < 3;
      mesh.receiveShadow = true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, _colour.setRGB(1, 1, 1));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.position.copy(this.origin);
      mesh.userData.next = { count: 0, matrix: new Float32Array(CAPACITY[level] * 16), colour: new Float32Array(CAPACITY[level] * 3) };
      this.planet.group.add(mesh);
      this.meshes.push(mesh);
      return mesh;
    });
    this.round = null;
    this.dirty = true;
  }

  update(camLocal, now = performance.now()) {
    if (!this.scans.length) return;
    this.schedule(_up.copy(camLocal).normalize());
    this.unpack();
    if (this.round) {
      const until = performance.now() + SLICE;
      while (this.round && performance.now() < until) if (this.round.next().done) this.round = null;
      return;
    }
    // A piece that is still coming in is looked at again until it is there;
    // otherwise only a move worth noticing at a wall's own scale.
    const moved = this.assigned.distanceTo(camLocal), since = now - (this.assignedAt ?? 0);
    if (moved > 12 || (since > 70 && (this.dirty || this.arriving)) || (since > 350 && (moved > 0.6 || this.meshes.length && since > 900))) {
      this.assignedAt = now;
      this.assigned.copy(camLocal);
      this.round = this.sort(camLocal.clone(), now);
    }
  }

  assign(camLocal, now) {
    this.round = null;
    for (const part of this.sort(camLocal, now)) void part;
  }

  // The ground is drawn coarser far off than it is walked on. A piece goes
  // with the ground as drawn, the shortest way: straight out of its face.
  drawnLift(cell, k, distance, turn) {
    if (distance <= 130) return 0;
    const { data } = cell, o = k * PIECE.stride;
    if (Number.isNaN(cell.lift[k]) || (k & 7) === turn) {
      const hit = cell.hits[k] ??= { track: true }, mesh = hit.node?.mesh;
      if (!mesh?.visible || hit.node.splitActive || mesh.geometry.id !== hit.geometryId || mesh.geometry.attributes.aLodMorph?.version !== hit.version) {
        hit.node = null;
        const deep = Math.hypot(data[o + 10], data[o + 11], data[o + 12]), proud = data[o + PIECE.proud] / deep;
        _v.set(data[o + 1] - data[o + 10] * proud, data[o + 2] - data[o + 11] * proud, data[o + 3] - data[o + 12] * proud).normalize();
        const drawn = this.planet.lod?.renderedRadiusAt?.(_v, hit), most = data[o + PIECE.reach] * 0.5;
        cell.lift[k] = drawn == null ? 0 : Math.max(-most, Math.min(most, (drawn - this.planet.R - data[o + PIECE.height]) / Math.hypot(1, data[o + PIECE.slope]))) / deep;
      }
    }
    return cell.lift[k] * smooth(130, 340, distance);
  }

  // Hand every piece to the mesh of its level of detail. A mountain range is
  // twenty thousand of them: a round takes several frames, and is shown when
  // it is complete.
  * sort(camLocal, now) {
    this.dirty = this.arriving = false;
    const origin = this.origin.distanceToSquared(camLocal) > 1200 * 1200 ? camLocal : this.origin, near = [];
    for (const mesh of this.meshes) mesh.userData.next.count = 0;
    const turn = this.turn = ((this.turn ?? 0) + 1) & 7;
    let looked = 0, drawn = 0;
    _up.copy(camLocal).normalize();
    for (const tier of this.tiers) for (const cell of tier.cells.values()) {
      const { data, count } = cell;
      if (!count) continue;
      if ((looked += count) > 400) { looked = 0; yield; _up.copy(camLocal).normalize(); }
      const age = smooth(0, SETTLED, now - cell.born);
      if (age < 1) this.arriving = true;
      for (let k = 0; k < count; k++) {
        const o = k * PIECE.stride, scan = this.scans[data[o]];
        if (!scan.meshes) continue;
        const distance = Math.hypot(data[o + 1] - camLocal.x, data[o + 2] - camLocal.y, data[o + 3] - camLocal.z), reach = data[o + PIECE.reach];
        const rim = Math.min(tier.radius, reach * SEEN);
        const stands = 1 - smooth(rim * 0.76, rim, distance);
        let shown = scan.fades ? age : age * stands;
        if (shown < 0.02 || stands < 0.02) continue;
        // Without the dither (WebGL) they come in whole, each at its own distance.
        if (!scan.fades) { if (shown < 0.06 + 0.88 * data[o + PIECE.own]) continue; shown = 1; }
        const ratio = distance / reach, held = cell.level[k];
        let level = ratio < LEVELS[0] ? 0 : ratio < LEVELS[1] ? 1 : ratio < LEVELS[2] ? 2 : 3;
        if (held < level && ratio < LEVELS[held] * 1.08) level = held;
        while (level < 3 && scan.meshes[level].userData.next.count >= CAPACITY[level]) level++;
        const { next } = scan.meshes[level].userData, i = next.count;
        if (i >= CAPACITY[level]) continue;
        cell.level[k] = level;
        // (all of it that stands out, in lengths of its own way out)
        const sunk = scan.fades && stands < 1 ? (1 - stands) * Math.max(0, data[o + PIECE.proud] / Math.hypot(data[o + 10], data[o + 11], data[o + 12]) + 0.5 * scan.about.size[2]) : 0;
        const lift = this.drawnLift(cell, k, distance, turn) - sunk, m = next.matrix, at = i * 16;
        for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m[at + c * 4 + r] = data[o + PIECE.axes + c * 3 + r];
        m[at + 12] = data[o + 1] - origin.x + data[o + 10] * lift;
        m[at + 13] = data[o + 2] - origin.y + data[o + 11] * lift;
        m[at + 14] = data[o + 3] - origin.z + data[o + 12] * lift;
        m[at + 3] = scan.fades ? 1 - shown : 0;
        m[at + 7] = scan.fades ? cell.soil[k] : 0;
        m[at + 11] = scan.fades ? data[o + PIECE.cover] : 0;
        m[at + 15] = scan.fades ? data[o + PIECE.bed] : 1;
        for (let c = 0; c < 3; c++) next.colour[i * 3 + c] = cell.colour[k * 3 + c];
        next.count = i + 1;
        drawn++;
        if (shown * stands > 0.9 && distance < reach + 1500) {
          // (a ship asks for what is under it, however far down)
          const over = (data[o + 1] - camLocal.x) * _up.x + (data[o + 2] - camLocal.y) * _up.y + (data[o + 3] - camLocal.z) * _up.z;
          if (distance * distance - over * over < (reach + BENEATH) ** 2) near.push({ data, o, grid: scan.about.grid, touch: distance < reach + TOUCH });
        }
      }
    }
    if (origin !== this.origin) this.origin.copy(origin);
    for (const mesh of this.meshes) {
      const { next } = mesh.userData;
      mesh.count = next.count;
      mesh.instanceMatrix.array.set(next.matrix.subarray(0, next.count * 16));
      mesh.instanceColor.array.set(next.colour.subarray(0, next.count * 3));
      mesh.position.copy(this.origin);
      publishScanBatch(mesh, 'stone');
      mesh.boundingSphere = null;
    }
    this.near = near;
    this.count = drawn;
  }

  // Set `_line` to the vertical through `local` in a piece's own metres.
  line(piece, local, up) {
    const { data, o } = piece;
    const x = local.x - data[o + 1], y = local.y - data[o + 2], z = local.z - data[o + 3], reach = data[o + PIECE.reach] + 4;
    // the piece's own height above or below does not matter to a ship flying over it
    const over = x * up.x + y * up.y + z * up.z;
    if (x * x + y * y + z * z - over * over > reach * reach || Math.abs(over) > reach + 60) return false;
    for (let c = 0; c < 3; c++) {
      const a = o + PIECE.axes + c * 3, f = 1 / (data[a] ** 2 + data[a + 1] ** 2 + data[a + 2] ** 2);
      _line[c] = (x * data[a] + y * data[a + 1] + z * data[a + 2]) * f;
      _line[c + 3] = (up.x * data[a] + up.y * data[a + 1] + up.z * data[a + 2]) * f;
    }
    return true;
  }

  // Metres from `local` up to the top of the walls over it; -Infinity where there is none.
  heightOver(planet, local) {
    if (planet !== this.planet || !this.near.length) return -Infinity;
    let above = -Infinity;
    _up.copy(local).normalize();
    for (const piece of this.near) {
      if (!this.line(piece, local, _up)) continue;
      const { grid } = piece;
      let from = -piece.data[piece.o + PIECE.reach] - 60, to = -from;
      for (const [q, d, lo, n] of [[_line[0], _line[3], grid.x0, grid.nx], [_line[1], _line[4], grid.y0, grid.ny]]) {
        const hi = lo + n * grid.cell;
        if (Math.abs(d) < 1e-6) { if (q < lo || q > hi) from = Infinity; continue; }
        from = Math.max(from, Math.min((lo - q) / d, (hi - q) / d));
        to = Math.min(to, Math.max((lo - q) / d, (hi - q) / d));
      }
      // down from the top until the line is in the rock, then back to its skin
      const step = Math.min(4, Math.max(0.25, 0.8 * grid.cell / Math.max(1e-3, Math.hypot(_line[3], _line[4]))));
      let t = to;
      while (t > above && t >= from && !within(grid, t)) t -= step;
      if (t <= above || t < from) continue;
      let clear = t + step;
      for (let k = 0; k < 6; k++) { const mid = (t + clear) / 2; if (within(grid, mid)) t = mid; else clear = mid; }
      above = clear;
    }
    return above;
  }

  // Whether a ship setting down at `local` would have a wall over its pad.
  clearPad(planet, local) {
    if (planet !== this.planet) return true;
    _up.copy(local).normalize();
    return !this.near.some((piece) => {
      if (!this.line(piece, local, _up)) return false;
      const { data, o, grid } = piece, pad = 14 / Math.hypot(data[o + 4], data[o + 5], data[o + 6]), tall = 14 / Math.hypot(data[o + 7], data[o + 8], data[o + 9]);
      return _line[0] > grid.x0 - pad && _line[0] < grid.x0 + grid.nx * grid.cell + pad
        && _line[1] > grid.y0 - tall && _line[1] < grid.y0 + grid.ny * grid.cell + tall && _line[2] < 14 / Math.hypot(data[o + 10], data[o + 11], data[o + 12]) * 2;
    });
  }

  // A walker climbs what is a step high, comes down on a ledge, and is kept out of the rest.
  resolveWalk(walk) {
    if (walk.planet !== this.planet || !this.near.length) return;
    const up = _up.copy(walk.posLocal).normalize();
    const foot = _foot.copy(walk.posLocal).addScaledVector(up, -walk.eyeHeight);
    // what was fallen through since the last frame can still be landed on
    const fell = walk.previousPosLocal && walk.vR < 0 ? Math.max(0, walk.previousPosLocal.length() - walk.posLocal.length()) : 0;
    let lift = 0;
    for (const piece of this.near) {
      if (!piece.touch || !this.line(piece, foot, up) || !within(piece.grid, 0)) continue;
      let t = 0;
      while (t <= STEP + fell && within(piece.grid, t)) t += 0.04;
      if (t <= STEP + fell && walk.vR <= 0.5) { lift = Math.max(lift, t); continue; }
      const { data, o } = piece;
      _w.set(data[o + 10], data[o + 11], data[o + 12]);
      _w.addScaledVector(up, -_w.dot(up)).normalize();
      let out = 0;
      do { out += 0.05; this.line(piece, _v.copy(foot).addScaledVector(_w, out), up); } while (out < 2 && within(piece.grid, STEP));
      walk.posLocal.addScaledVector(_w, out);
      foot.addScaledVector(_w, out);
    }
    if (lift > 0) {
      walk.posLocal.addScaledVector(up, lift);
      walk.vR = Math.max(0, walk.vR);
      walk.grounded = true;
    }
  }
}

const _line = new Float64Array(6);
// Whether the point `t` metres up that line is behind the face.
function within(grid, t) {
  const x = (_line[0] + _line[3] * t - grid.x0) / grid.cell, y = (_line[1] + _line[4] * t - grid.y0) / grid.cell;
  const i = Math.floor(x), j = Math.floor(y);
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) return false;
  const front = grid.front[j * grid.nx + i];
  return front !== -32768 && _line[2] + _line[5] * t < front / 100;
}
