// Broad shelter and contact under actual scrub and stone footprints. The
// walker has a separate centimetre-scale chart for individual grass roots.
import * as THREE from 'three';
import { plantSeed, randomLane } from './cell-sampling.js';
import { excludedRoot } from './plant-footprints.js';

export const SHELTER_SIZE = 512;
const SIZE = SHELTER_SIZE, STEP = 2, SPAN = SIZE * STEP;
const point = new THREE.Vector3(), local = new THREE.Vector3();
const shrubs = new WeakMap();

// A cell stays in the field cache through many updates. Recover its sparse
// accepted roots once, using the same random lanes as GPU placement.
function roots(cell, field) {
  const cached = shrubs.get(cell);
  if (cached) return cached;
  const list = [], d = cell.data, stride = field.stride;
  const threshold = Math.fround(d[11] * Math.fround(field.shrubDensity));
  for (let lane = 0; lane < stride * stride; lane++) {
    const seed = plantSeed(cell.seed, lane, 2);
    if (randomLane(seed, 0) >= threshold) continue;
    const s = (lane % stride + randomLane(seed, 1)) / stride;
    const t = (Math.floor(lane / stride) + randomLane(seed, 2)) / stride;
    for (let k = 0; k < 3; k++) {
      point.setComponent(k, cell.origin.getComponent(k) + d[k+4]*s + d[k+8]*t + d[k+12]*s*t
        + d[k+16] * cell.contact[lane]);
    }
    list.push({ root: point.clone(), width: 0.45 + 0.7 * randomLane(seed, 3),
      rank: randomLane(seed, 9), angle: randomLane(seed, 6) * Math.PI * 2 });
  }
  shrubs.set(cell, list);
  return list;
}

export class ScrubContact {
  constructor() {
    this.u = new THREE.Vector3();
    this.v = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.anchor = new THREE.Vector3();
  }

  clear() {
    if (this.desc?.scrub === this) this.desc.scrub = null;
    this.desc = null;
    this.map?.dispose();
    this.map = null;
  }

  sync(eye, u, v) {
    if (eye.distanceToSquared(this.eye) > SPAN ** 2) {
      u.set(0, 0, 0, 0);
      v.set(0, 0, 0, 0);
      return;
    }
    // Subtract the tile centre before converting to the GPU's float32.
    u.set(this.u.x, this.u.y, this.u.z, 0.5 + eye.dot(this.u) - this.x);
    v.set(this.v.x, this.v.y, this.v.z, 0.5 + eye.dot(this.v) - this.y);
  }

  stamp(root, radius, strength, dx = 0, dy = 0, start = 0) {
    const x = (root.dot(this.u) - this.x + 0.5) * SIZE - 0.5 + dx / STEP;
    const y = (root.dot(this.v) - this.y + 0.5) * SIZE - 0.5 + dy / STEP;
    const r = radius / STEP, k = 1 / (r * r);
    const x1 = Math.min(SIZE - 1, Math.floor(x+r)), y1 = Math.min(SIZE - 1, Math.floor(y+r));
    const data = this.map.image.data;
    for (let j = Math.max(0, Math.ceil(y-r)); j <= y1; j++) {
      const row = start + j * SIZE, w = 1 - (y-j)*(y-j)*k;
      for (let i = Math.max(0, Math.ceil(x-r)); i <= x1; i++) {
        const f = w - (x-i)*(x-i)*k;
        if (f > 0) data[row+i] = Math.max(data[row+i], 255 * strength * f * f);
      }
    }
  }

  // Work in the same orientation as the actual scan. A narrow skirt
  // follows the buried toe, then broadens where blocks roll downslope.
  scree(rock) {
    const [sx,,sz] = rock.asset.about.size;
    const w = sx*rock.scale, depth = sz*rock.scale;
    const down = point.set(0,0,1).applyQuaternion(rock.quaternion);
    const side = local.set(1,0,0).applyQuaternion(rock.quaternion);
    const dx = down.dot(this.u)*SPAN, dy = down.dot(this.v)*SPAN;
    const sxu = side.dot(this.u)*SPAN, syv = side.dot(this.v)*SPAN;
    const start = SIZE * SIZE;
    for (let k = -1; k <= 1; k++) {
      const along = depth*(k === 0 ? .32 : .22), across = w*k*.32;
      this.stamp(rock.root, w*.37 + depth*.16, .95,
        dx*along + sxu*across, dy*along + syv*across, start);
    }
    const skew = (rock.turn-3.5)*w*.057;
    for (let k=1; k<=3; k++) {
      const along = depth*(.31+.28*k), across = skew*k*.48;
      this.stamp(rock.root, w*(.22+.064*k) + depth*.21, .85-.16*k,
        dx*along + sxu*across, dy*along + syv*across, start);
    }
  }

  update(scatter, rocks, camera, altitude) {
    const { planet, shrubField: field } = scatter;
    const desc = planet?.terrainMaterial?.userData?.wgslWorld;
    if (!desc || altitude > 620 || field.planet !== planet) {
      if (this.desc) this.clear();
      return;
    }
    const stones = rocks.planet === planet ? rocks.groundContacts : null;
    const now = performance.now();
    const reset = this.desc !== desc || this.anchor.distanceToSquared(camera) > 4096 ** 2;
    if (reset) {
      this.clear();
      this.desc = desc;
      desc.scrub = this;
      this.anchor.copy(camera);
      const up = point.copy(camera).normalize();
      this.u.set(0, 1, 0);
      if (Math.abs(up.y) > 0.9) this.u.set(1, 0, 0);
      this.u.cross(up).normalize().multiplyScalar(1 / SPAN);
      this.v.crossVectors(up, this.u);
      this.map = new THREE.DataTexture(new Uint8Array(SIZE * SIZE), SIZE, SIZE, THREE.RedFormat);
      this.map.magFilter = this.map.minFilter = THREE.LinearFilter;
      this.map.name = 'scrub and boulder shelter';
    } else if (this.eye.distanceToSquared(camera) < 24 ** 2 &&
      (now - this.updated < 250 || (this.revision === field.revision && this.rocks === rocks.contactRevision &&
       this.camp === field.camp && this.site === field.site))) return;
    this.updated = now;
    this.eye.copy(camera);
    this.revision = field.revision;
    this.rocks = rocks.contactRevision;
    this.camp = field.camp;
    this.site = field.site;
    this.x = Math.round(camera.dot(this.u)*SIZE)/SIZE;
    this.y = Math.round(camera.dot(this.v)*SIZE)/SIZE;
    // The upper R8 square remains the grass input. Allocate a second
    // square only on encountering a cliff, without changing its UVs.
    if (this.map.image.height === SIZE && stones?.some(rock => rock.asset?.role === 'cliff')) {
      this.map.image = { data: new Uint8Array(2*SIZE*SIZE), width: SIZE, height: SIZE*2 };
    }
    this.map.image.data.fill(0);
    for (const cell of field.cells) {
      for (const {root, width, rank, angle} of roots(cell, field)) {
        const d = root.distanceTo(camera);
        if (d >= field.radius || excludedRoot(field.boxData, field.boxCount, local.copy(root).sub(field.origin), 1.1*width)) continue;
        const fade = 1 - THREE.MathUtils.smoothstep(d / field.radius, 0.62, 1);
        if (rank >= fade) continue;
        this.stamp(root, 2.4 + width * 3.2, fade * 0.82);
        // A broken skirt of sheltered growth, following each crown's yaw.
        const reach = 2.2 + width * 2.6;
        this.stamp(root, reach * 1.48, fade * 0.42, reach * Math.cos(angle), reach * Math.sin(angle));
      }
    }
    if (stones) for (const rock of stones) {
      if (rock.asset?.role === 'cliff') {
        this.scree(rock);
        this.stamp(rock.root, 1.14*rock.contactRadius, .65);
        continue;
      }
      const r = Math.min(16, rock.contactRadius);
      this.stamp(rock.root, 2.1 + r * 2.25, Math.min(1, r));
      this.stamp(rock.root, 2.8 + r * 2.4, Math.min(0.44, r * 0.32), r * 1.4, -r * 0.7);
    }
    this.map.needsUpdate = true;
  }
}
