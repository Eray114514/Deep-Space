// A rolling chart in the tangent plane of the walk. Its texels store contact
// occlusion, not sunlight. They stay underneath roots when the sun moves.
// Repaint only entering squares. Their gutter includes crowns
// planted by a neighbour, so neither the chart seam nor a rebase cuts a tuft.
import { Drift, Motes } from './forest-details.js';
import { groveAt, undergrowth } from './grove.js';
import * as THREE from 'three';
import { cellDensity, cellPoverty } from './cell-sampling.js';
import { plantSeed, randomLane, swardScale } from './surface-cells.js';
import { excludedRoot } from './plant-footprints.js';
import { publishScanBatch } from './scan-batch.js';
import { COVER_WAVES } from '../terrain-detail-frame.js';
import { groundColour } from '../rock-cover.js';
import { packGround, packSoil } from '../rock-lanes.js';

const TILE = 4, RES = 128, ROW = 5, SIZE = RES * ROW, PERIOD = TILE * ROW;
const PX = RES / TILE;
const index = n => ((n % ROW) + ROW) % ROW;
// The chart rebases every 512 m, so these 4 m bins cannot alias.
const bin = (x, y) => y * 1024 + x;
const GUTTER = 0.75;
const delta = new THREE.Vector3(), up = new THREE.Vector3(), right = new THREE.Vector3();
const axis = new THREE.Vector3(), across = new THREE.Vector3(), point = new THREE.Vector3();
const mat = new THREE.Matrix4(), scale = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
const sample = { normal: new THREE.Vector3() }, soil = new THREE.Color();
const natural = ['dead_branch', 'granite_rock', 'sharp_granite', 'beach_rock'];
const SHADOWED = 0.09;   // metres: smaller chips cast less than a texel of shadow
const smooth = THREE.MathUtils.smoothstep;

function contactTexture(size) {
  const map = new THREE.DataTexture(new Uint8Array(size * size), size, size, THREE.RedFormat);
  map.name = 'soil contact';
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  return map;
}

export const emptyContact = contactTexture(1);

// A soft footprint with a narrow core. Combining optical depth this way
// bounds the total shade under overlapping crowns.
function stamp(tile, x, y, radius, strength) {
  const l = Math.max(0, Math.ceil(x - radius)), r = Math.min(RES - 1, Math.floor(x + radius));
  const b = Math.max(0, Math.ceil(y - radius)), t = Math.min(RES - 1, Math.floor(y + radius));
  const k = 1 / (radius * radius), data = tile.data;
  for (let j = b; j <= t; j++) {
    const row = tile.offset + j * SIZE;
    const dy = 1 - (y - j) * (y - j) * k;
    for (let i = l; i <= r; i++) {
      const w = dy - (x - i) * (x - i) * k;
      if (w > 0) data[row + i] += (255 - data[row + i]) * w * w * strength + 0.5;
    }
  }
}

function wear(p) {
  const wave = ([x, y, z]) => Math.sin(x * p.x + y * p.y + z * p.z);
  const a = wave(COVER_WAVES[0]), b = wave(COVER_WAVES[1]), c = wave(COVER_WAVES[2]), d = wave(COVER_WAVES[3]);
  return 0.5 + 0.19 * a + 0.135 * b + 0.105 * c + 0.07 * d + 0.08 * a * d;
}

// Cache the same stride, rank, jitter, width and azimuth used by GPU
// placement. Tangential coordinates do not depend on the chunk's LOD lift.
function projectCell(chart, cell, field) {
  const d = cell.data, stride = field.stride, bins = new Map(), poor = cellPoverty(d[7]);
  up.fromArray(d, 16);
  axis.crossVectors(Math.abs(up.y) > 0.93 ? X : Y, up).normalize();
  across.crossVectors(axis, up);
  for (let lane = 0; lane < stride * stride; lane++) {
    const seed = plantSeed(cell.seed, lane, 0);
    if (randomLane(seed, 0) >= Math.fround(cellDensity(d[7]) * chart.density)) continue;
    const s = (lane % stride + randomLane(seed, 1)) / stride;
    const t = (Math.floor(lane / stride) + randomLane(seed, 2)) / stride;
    const width = (0.78 + 0.14 * randomLane(seed, 3)) * swardScale(d, 0, s, t, randomLane(seed, 10)).width;
    for (let k = 0; k < 3; k++) point.setComponent(k,
      cell.origin.getComponent(k) + d[k + 4] * s + d[k + 8] * t + d[k + 12] * s * t);
    if (field.boxCount && excludedRoot(field.boxData, field.boxCount, delta.copy(point).sub(field.origin), width * 0.75)) continue;
    // where poor ground stays bare no plant stands, but its stones lie there
    const gap = poor > 0.01 && wear(point) + 0.22 * (randomLane(seed, 22) - 0.5) > 1.02 - 0.62 * poor;
    const turn = randomLane(seed, 6) * 2 * Math.PI;
    right.copy(axis).multiplyScalar(Math.cos(turn)).addScaledVector(across, Math.sin(turn));
    delta.copy(point).sub(chart.origin);
    const x = delta.dot(chart.u), y = delta.dot(chart.v);
    const a = width * right.dot(chart.u), b = width * right.dot(chart.v);
    // Index projected lanes once per cell. A step into the next tile
    // doesn't need to scan every patch from every neighbouring cell.
    const lastX = Math.floor((x + GUTTER) / TILE), lastY = Math.floor((y + GUTTER) / TILE);
    for (let ty = Math.floor((y - GUTTER) / TILE); ty <= lastY; ty++) {
      for (let tx = Math.floor((x - GUTTER) / TILE); tx <= lastX; tx++) {
        const key = bin(tx, ty);
        let patches = bins.get(key);
        if (!patches) bins.set(key, patches = []);
        patches.push(x, y, a, b, seed, point.x, point.y, point.z, gap ? -1 - poor : poor);
      }
    }
  }
  return bins;
}

const STRIDE = 9;
export class WoodlandFloor {
  constructor() {
    this.origin = new THREE.Vector3();
    this.u = new THREE.Vector3();
    this.v = new THREE.Vector3();
    this.placed = new THREE.Vector3(Infinity, 0, 0);
    this.batches = new Map();
    this.tiles = [];
  }

  clear() {
    if (this.desc?.floor === this) this.desc.floor = null;
    this.motes?.clear();
    this.drift?.clear();
    this.drift = null;
    this.desc = null;
    this.map?.dispose();
    this.map = null;
    for (const { mesh } of this.batches.values()) {
      mesh.removeFromParent();
      mesh.dispose();
    }
    this.batches.clear();
    this.assets = this.projected = this.rootBins = this.grove = null;
    this.planted = false;
    this.planet = this.camp = this.site = null;
    this.tiles.length = 0;
  }

  // The actual draw camera can be a reflection or a portal. Never wrap the
  // walker's chart onto another part of the planet.
  sync(eye, u, v, centre) {
    delta.copy(eye).sub(this.origin);
    if (delta.distanceToSquared(this.centre) > 32 ** 2) {
      u.set(0, 0, 0, 0);
      v.set(0, 0, 0, 0);
      return;
    }
    u.set(this.u.x, this.u.y, this.u.z, delta.dot(this.u)).multiplyScalar(1 / PERIOD);
    v.set(this.v.x, this.v.y, this.v.z, delta.dot(this.v)).multiplyScalar(1 / PERIOD);
    centre?.set((this.tx + 0.5) / ROW, (this.ty + 0.5) / ROW);
  }

  // Borrow the existing scans. Keep their geometry, textures and material
  // owned by the rock library. These tiny pieces have no collision volume.
  attach(rocks) {
    this.assets = rocks.assets;
    for (const asset of rocks.assets) {
      if (!natural.includes(asset.id)) continue;
      if (!asset.geometries[2]) continue;
      for (const id of asset.id === natural[0] ? [asset.id] : [asset.id, asset.id + ':large']) {
        // (what is a hand across and a pace away needs its corners)
        const mesh = new THREE.InstancedMesh(asset.geometries[id === asset.id ? 2 : 1], asset.material, id === asset.id ? 1536 : 384);
        mesh.name = 'litter:' + id;
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.castShadow = id !== asset.id;
        mesh.count = 0;
        mesh.visible = false;
        mesh.setColorAt(0, rocks.tint.get(asset));
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        rocks.planet.group.add(mesh);
        this.batches.set(id, { mesh, asset, tint: rocks.tint.get(asset) });
      }
    }
  }

  reset(camera, field, density) {
    this.density = density;
    this.planet = field.planet;
    this.camp = field.camp;
    this.site = field.site;
    this.origin.copy(camera);
    up.copy(camera).normalize();
    this.u.crossVectors(Math.abs(up.y) > 0.93 ? X : Y, up).normalize();
    this.v.crossVectors(this.u, up);
    this.centre = new THREE.Vector3();
    this.projected = new WeakMap();
    this.rootBins = null;
    this.tiles.length = 0;
    this.map.image.data.fill(0);
    for (const { mesh } of this.batches.values()) mesh.position.copy(this.origin);
  }

  litter(tile, x, y, seed, wood, poor, gap) {
    // Open ground gathers mineral fragments, while windrows of broken
    // wood are much more common beneath trees. Keep a little of each; ground
    // too poor for trees has stones, the most where nothing covers it.
    const pick = randomLane(seed, 14), strewn = poor * (gap ? 1 : 0.3);
    if (pick > 0.36 + 0.25 * strewn) return;
    const bare = Math.max(smooth(wear(point), 0.30, 0.82), this.bed[2]);
    const stick = (wood ? .12 : .024) * (.55 + bare) * (1-smooth(this.bed[2],.17,.82)) * (1 - smooth(poor,.08,.3));
    const verge = smooth(this.bed[2],.09,.34)*(1-smooth(this.bed[2],.38,.67));
    const stone = (wood ? 0.03 : 0.06) + 0.13 * bare + .16 * verge + 0.42 * strewn;
    if (pick >= stick + stone) return;
    const twig = pick < stick;
    // (in a swamp whatever is heavier has long gone under)
    if (tile.swamp && !twig) return;
    // (what is larger than a hand is the rock library's: these end 8 m away)
    const fraction = randomLane(seed, 16);
    const size = twig ? 0.13 + 0.39 * fraction ** 2 : 0.038 + (0.104 + 0.07 * strewn) * fraction ** 2;
    const batch = this.batches.get(twig ? natural[0] : natural[1 + Math.floor(randomLane(seed, 15) * 3)] + (size > SHADOWED ? ':large' : ''));
    if (!batch) return;
    const factor = size / batch.asset.longest;
    up.copy(point).normalize();
    if (batch.asset.fades && tile.soil === undefined) {
      const height = point.length() - this.planet.R;
      tile.soil = packSoil(groundColour(this.planet, up, height, gap ? 'rock' : wood ? 'forest' : height < 6 ? 'shore' : 'grass', soil));
    }
    const turn = randomLane(seed, 17) * 2 * Math.PI;
    axis.crossVectors(Math.abs(up.y) > 0.93 ? X : Y, up).normalize().applyAxisAngle(up, turn);
    const height = batch.asset.about.size[1] * factor;
    // Both sides of a seam receive the shade. Only one owns the mesh.
    const owns = x >= -0.5 && x < RES - 0.5 && y >= -0.5 && y < RES - 0.5;
    const flat = twig ? 1 : 0.6 + 0.35 * randomLane(seed, 18), sunk = twig ? 0.038 : 0.085, bed = packGround(sunk / flat, 0, 0);
    const piece = (dir, scale, shade) => {
      if (owns) tile.pieces.push({ batch, axis:axis.clone(), up:dir.clone(), factor:factor * scale, flat, bed,
        offset:-sunk * height * scale, shade,
        anchor:new THREE.Vector3(), rotation:new THREE.Quaternion() });
    };
    // (one that lies in a swamp is steeped through: brown, and as dark as the mud)
    const tone = (twig ? (tile.swamp ? 0.075 : 1.15) : 0.95) * (0.68 + 0.65 * randomLane(seed, 19));
    piece(up, 1, tone);
    if (twig) {
      const dx = axis.dot(this.u) * size * PX, dy = axis.dot(this.v) * size * PX;
      for (let k = -4; k <= 4; k++) stamp(tile, x + dx * k * 0.1, y + dy * k * 0.1, 0.8 + size * 2.8, 0.42);
    } else {
      stamp(tile, x, y, 0.6 + size * PX * 0.82, 0.78);
      // Finer chips trail away from some larger stones.
      const chips = Math.floor(randomLane(seed, 21) * 3.5);
      for (let i = 0; i < chips; i++) {
        axis.applyAxisAngle(up, 1.4 + randomLane(seed, i + 22) * 2.8);
        const distance = size * (0.9 + randomLane(seed, i + 25) * 1.8);
        const k = 0.30 + randomLane(seed, i + 28) * 0.45;
        piece(delta.copy(point).addScaledVector(axis, distance).normalize(), k, tone * (0.76 + k * 0.47));
        stamp(tile, x + axis.dot(this.u) * distance * PX, y + axis.dot(this.v) * distance * PX,
          0.5 + size * k * PX * 0.72, 0.72);
      }
    }
  }

  // Grass and trees publish independently. Repaint only tiles where a
  // trunk actually appeared, moved on the slope, or was knocked down.
  indexRoots(grove) {
    this.grove = grove;
    this.treeRevision = grove?.version;
    this.rootBins = new Map();
    for (const tree of grove?.trees || []) for (const contact of tree.contacts || []) {
      if (contact.height) continue;
      delta.copy(contact.p).sub(this.origin);
      const x = delta.dot(this.u), y = delta.dot(this.v);
      const tag = Math.floor(tree.variation*65536) ^ Math.imul(Math.round(x*PX),7919) ^ Math.imul(Math.round(y*PX),104729);
      for (let j=Math.floor((y-.5)/TILE); j<=Math.floor((y+.5)/TILE); j++) {
        for (let i=Math.floor((x-.5)/TILE); i<=Math.floor((x+.5)/TILE); i++) {
          const key = bin(i,j);
          let group = this.rootBins.get(key);
          if (!group) this.rootBins.set(key,group = { hash:0, edge:[] });
          group.hash = (group.hash+Math.imul(tag ^ contact.column,16777619))|0;
          group.edge.push({ tree,contact });
        }
      }
    }
  }

  paint(tx, ty, field, crowns, plants) {
    const data = this.map.image.data;
    const offset = (index(tx) + index(ty) * SIZE) * RES;
    const grove = groveAt(field.planet);
    this.bed ??= new Float32Array(4);
    const tile = { tx, ty, offset, data, leaves:[], pieces:[], sampledAt:-Infinity };
    for (let row = offset; row < offset + SIZE * RES; row += SIZE) data.fill(0, row, row + RES);
    const x0 = tx * TILE, y0 = ty * TILE;
    const key = bin(tx, ty);
    const local = delta.copy(this.origin).addScaledVector(this.u, x0 + TILE / 2).addScaledVector(this.v, y0 + TILE / 2);
    // Select in the tangent plane: a steep hillside may lie many metres
    // above or below the chart origin even when directly underneath us.
    const cx = local.dot(this.u), cy = local.dot(this.v);
    tile.swamp = !!field.planet.landform && field.planet.groundAt(up.copy(local).normalize()).marsh > 0.2;
    for (let i = 0; i < this.limit; i++) {
      const cell = field.cells[i];
      if (Math.abs(cell.origin.dot(this.u) - cx) > 19 || Math.abs(cell.origin.dot(this.v) - cy) > 19) continue;
      let bins = this.projected.get(cell);
      if (!bins) {
        bins = projectCell(this, cell, field);
        this.projected.set(cell, bins);
      }
      const patches = bins.get(key);
      if (!patches) continue;
      for (let j = 0; j < patches.length; j += STRIDE) {
        const dx = patches[j] - x0, dy = patches[j + 1] - y0;
        const x = dx * PX - 0.5, y = dy * PX - 0.5;
        const a = patches[j + 2] * PX, b = patches[j + 3] * PX;
        point.fromArray(patches, j + 5);
        if (grove) grove.sample(point,this.bed);
        else this.bed.fill(0);
        const poor = patches[j + 8], gap = poor < 0;
        const turf = gap ? 0 : 1-smooth(this.bed[0],.23,.98);
        for (let k = 0; k < crowns.length && turf > .02; k += 2) {
          const s = crowns[k], t = crowns[k + 1];
          const r = 2.2 + 1.25 * (0.5 + s - t);
          stamp(tile, x + a * s - b * t, y + b * s + a * t, r, .85*turf);
        }
        if (grove) {
          if (x >= -.5 && x < RES-.5 && y >= -.5 && y < RES-.5 &&
              (cell.woodland || this.bed[0] + this.bed[3] > .25)) {
            tile.leaves.push({ point:point.clone(), seed:patches[j+4] });
          }
        }
        if (this.batches.size) {
          this.litter(tile, x, y, patches[j + 4], cell.woodland, gap ? -1 - poor : poor, gap);
        }
      }
    }
    // Narrow ambient occlusion follows the actual edge of the buried bole.
    const roots = this.rootBins?.get(key);
    tile.rootHash = roots?.hash;
    for (const {tree,contact} of roots?.edge || []) {
      const {p,span,column} = contact;
      delta.copy(p).sub(this.origin);
      const x = delta.dot(this.u)-x0, y = delta.dot(this.v)-y0;
      if (x < -.5 || x > TILE+.5 || y < -.5 || y > TILE+.5) continue;
      stamp(tile,x*PX-.5,y*PX-.5,PX*(.09+span),.61);
      const seed = (tree.variation*2147483647 + column*7919) >>> 0;
      if (randomLane(seed,68) > .68) continue;
      axis.copy(p).sub(tree.root);
      axis.addScaledVector(tree.up,-axis.dot(tree.up)).normalize();
      const mark = point.copy(p).addScaledVector(axis,.026+.18*randomLane(seed,69));
      delta.copy(mark).sub(this.origin);
      const a = delta.dot(this.u)-x0, b = delta.dot(this.v)-y0;
      if (a >= 0 && a < TILE && b >= 0 && b < TILE) {
        tile.leaves.push({ point:mark.clone(),seed,bank:true });
      }
    }
    // The heel and ball of a worn print are separate contact shadows.
    for (const {p,axis,strength} of grove?.prints || []) {
      delta.copy(p).sub(this.origin);
      const x = delta.dot(this.u)-x0, y = delta.dot(this.v)-y0;
      for (const s of [-.089,-.025,.006,.052,.086]) {
        stamp(tile,(x+s*axis.dot(this.u))*PX-.5,(y+s*axis.dot(this.v))*PX-.5,
          s < -.06 ? 2.19 : 2.63,.65*strength);
      }
    }
    // A broad ambient shadow under the canopy of each scanned fern.
    if (plants?.ready) for (const cell of plants.cells.values()) {
      if (!cell.count || Math.abs(cell.centre.dot(this.u) - cx) > 20 || Math.abs(cell.centre.dot(this.v) - cy) > 20) continue;
      for (let i = 0; i < cell.count; i++) {
        const p = i * 3;
        delta.fromArray(cell.root, p).sub(this.origin);
        const x = (delta.dot(this.u) - x0) * PX - 0.5, y = (delta.dot(this.v) - y0) * PX - 0.5;
        if (x < -32 || x > RES + 32 || y < -32 || y > RES + 32) continue;
        const id = plants.kinds[cell.kind[i]].id;
        const fern = id.endsWith('_fern');
        const growth = undergrowth(grove, point.fromArray(cell.root,p), id);
        stamp(tile, x, y, PX * Math.min(1, (fern ? 0.39 : 0.13) * cell.scale[i] * growth), fern ? 0.67 : 0.48);
      }
    }
    return tile;
  }

  draw(camera, lod, now) {
    for (const { mesh } of this.batches.values()) mesh.count = 0;
    const x = camera.dot(this.u), y = camera.dot(this.v);
    for (const tile of this.tiles) {
      if (!tile) continue;
      const dx = Math.max(0, Math.abs(x - (tile.tx + 0.5) * TILE) - TILE / 2);
      const dy = Math.max(0, Math.abs(y - (tile.ty + 0.5) * TILE) - TILE / 2);
      if (dx * dx + dy * dy > 8.3 ** 2) continue;
      // Entering a new row does not invalidate hits in the other rows.
      const refresh = now - tile.sampledAt > 300;
      if (refresh) tile.sampledAt = now;
      this.drawTile(tile, camera, lod, refresh);
    }
    for (const { mesh } of this.batches.values()) publishScanBatch(mesh, 'stone');
  }

  drawTile(tile, camera, lod, refresh) {
    for (const piece of tile.pieces) {
      const { batch, axis:forward, anchor, up:radial } = piece;
      const { mesh, tint } = batch;
      if (refresh || !piece.valid) {
        const r = lod.renderedRadiusAt(radial, sample);
        piece.valid = r != null && sample.cellSize <= 12;
        if (!piece.valid) continue;
        anchor.copy(radial).multiplyScalar(r).addScaledVector(sample.normal, piece.offset).sub(this.origin);
        across.crossVectors(forward, sample.normal).normalize();
        right.crossVectors(sample.normal, across);
        piece.rotation.setFromRotationMatrix(mat.makeBasis(right, sample.normal, across));
      }
      const d = anchor.distanceTo(camera);
      if (d >= 7.8 || mesh.count === mesh.instanceMatrix.count) continue;
      const s = piece.factor * (1 - smooth(d, 5.2, 7.8));
      scale.set(s, s * piece.flat, s);
      mat.compose(anchor, piece.rotation, scale);
      if (batch.asset.fades) {   // (rock-lanes.js)
        mat.elements[7] = tile.soil;
        mat.elements[15] = piece.bed;
      }
      mesh.setMatrixAt(mesh.count, mat);
      const colour = mesh.instanceColor.array, k = 3 * mesh.count++;
      colour[k] = tint.r * piece.shade;
      colour[k + 1] = tint.g * piece.shade * (tile.swamp ? 0.80 : 1);
      colour[k + 2] = tint.b * piece.shade * (tile.swamp ? 0.56 : 1);
    }
  }

  update(scatter, rocks, plants, camera, altitude) {
    const { planet, field } = scatter;
    const desc = planet?.terrainMaterial?.userData.wgslWorld;
    const source = scatter.meshes.grassNear;
    const crowns = source?.geometry.userData.crowns;
    // A same-body teleport can leave the old field visible until the next
    // publication. Never stamp those cells into the destination chart.
    const stale = planet && field.publishedAnchor && delta.copy(camera).normalize().multiplyScalar(planet.R)
      .distanceToSquared(field.publishedAnchor) > field.radius ** 2;
    if (altitude > 18 || stale || !source?.visible || !crowns || !desc || !field.cells.length ||
        field.planet !== planet || field.initial || !planet.lod?.renderedRadiusAt) {
      if (this.desc) this.clear();
      return;
    }
    const assets = rocks.ready && rocks.planet === planet ? rocks.assets : null;
    if (this.desc !== desc || this.assets !== assets) {
      this.clear();
      this.desc = desc;
      desc.floor = this;
      this.map = contactTexture(SIZE);
      if (assets) this.attach(rocks);
    }
    const density = Math.fround(source.plantField.density);
    const ready = plants.ready && plants.planet === planet && plants.queue.length === 0 && !plants.pending?.size;
    const grove = groveAt(planet);
    const places = !!grove;
    if (places && planet.group) (this.motes ??= new Motes()).update(grove,camera);
    else this.motes?.clear();
    if (!this.projected || places !== this.places || this.density !== density || this.camp !== field.camp || this.site !== field.site ||
        this.origin.distanceToSquared(camera) > 512 ** 2 || (ready && !this.planted)) {
      this.reset(camera, field, density);
      this.places = places;
      this.planted = ready;
    }
    this.centre.copy(camera).sub(this.origin);
    const x = this.centre.dot(this.u), y = this.centre.dot(this.v);
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    let changed = false;
    const rootsChanged = !this.rootBins || this.grove !== grove || this.treeRevision !== grove?.version;
    if (rootsChanged) this.indexRoots(grove);
    if (rootsChanged || !this.tiles.length || this.tx !== tx || this.ty !== ty || this.pending) {
      this.limit = field.prefix(32, camera);
      const cold = !this.tiles.length;
      const rects = [];
      this.tx = tx;
      this.ty = ty;
      this.pending = false;
      let spare = 1;
      for (let j = ty - 2; j <= ty + 2; j++) for (let i = tx - 2; i <= tx + 2; i++) {
        const n = index(i) + ROW * index(j);
        const tile = this.tiles[n];
        if (tile?.tx === i && tile.ty === j && tile.rootHash === this.rootBins.get(bin(i,j))?.hash) continue;
        // A diagonal step can expose nine chart squares at once. Paint
        // everything in sight immediately, spread only the invisible corners.
        const dx = Math.max(0, Math.abs(x - (i + 0.5) * TILE) - TILE / 2);
        const dy = Math.max(0, Math.abs(y - (j + 0.5) * TILE) - TILE / 2);
        const urgent = cold || dx * dx + dy * dy <= 8.5 ** 2;
        if (!urgent && --spare < 0) {
          this.pending = true;
          continue;
        }
        this.tiles[n] = this.paint(i, j, field, crowns, plants);
        if (!cold) rects.push({ x:index(i) * RES, y:index(j) * RES, width:RES, height:RES });
        changed = true;
      }
      if (changed) {
        this.map.needsUpdate = true;
        this.map.userData.uploadRegions = { version:this.map.version, rects };
      }
    }
    const now = performance.now(), refresh = changed || now - this.lastSample > 300;
    if (refresh || this.placed.distanceToSquared(camera) > 0.1 ** 2) {
      this.draw(this.centre, planet.lod, now);
      if (places && planet.group) {
        this.drift ??= new Drift(planet,this.origin);
        if (changed || !this.leafEye || this.leafEye.distanceToSquared(camera) > .42**2 || now - this.swept > 900) {
          this.drift.draw(this,grove,planet.lod);
          (this.leafEye ??= new THREE.Vector3()).copy(camera);
          this.swept = now;
        }
      } else if (this.drift) {
        this.drift.clear();
        this.drift = null;
      }
      this.placed.copy(camera);
      if (refresh) this.lastSample = now;
    }
  }
}
