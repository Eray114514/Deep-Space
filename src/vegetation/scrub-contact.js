// Broad shelter and contact under actual scrub and stone footprints. The
// walker has a separate centimetre-scale chart for individual grass roots.
import * as THREE from 'three';
import { DROWNED, plantSeed, randomLane } from './cell-sampling.js';
import { excludedRoot } from './plant-footprints.js';
import { woodlandView } from './woodland-view.js';
import { RootBanks } from './forest-details.js';
import { Grove, forestFields } from './grove.js';
import { vegetationDisturbance } from './disturbance.js';
import { SCRUB_SPAN, scrubDeep, scrubKindOf, scrubSize } from './scrub-country.js';
import { standStrength } from './stand-tone.js';
import { woodCharts } from './understorey-light.js';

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
    if (randomLane(seed, 0) >= threshold || cell.contact[lane] < DROWNED / 2) continue;
    const s = (lane % stride + randomLane(seed, 1)) / stride;
    const t = (Math.floor(lane / stride) + randomLane(seed, 2)) / stride;
    for (let k = 0; k < 3; k++) {
      point.setComponent(k, cell.origin.getComponent(k) + d[k+4]*s + d[k+8]*t + d[k+12]*s*t
        + d[k+16] * cell.contact[lane]);
    }
    const kind = scrubKindOf(cell.contact[lane]);
    list.push({ root: point.clone(), width: SCRUB_SPAN[kind] * scrubSize(kind, randomLane(seed, 3), scrubDeep(cell.contact[lane])),
      rank: randomLane(seed, 9), angle: randomLane(seed, 6) * Math.PI * 2 });
  }
  shrubs.set(cell, list);
  return list;
}

export class ScrubContact {
  constructor() {
    this.localBed = woodlandView !== 'nobed';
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
    this.roots?.clear();
    this.grove = null;
    this.incoming = null;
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

  // The last of the plants' owners to run in a frame: both charts of the
  // canopy are up to date, for all that is about to be lit by them.
  update(scatter, rocks, camera, altitude) {
    this.refresh(scatter, rocks, camera, altitude);
    // (cells lie nearest first: the first is the one overhead, or there is no
    // wood here; a world whose woods are never charted has nothing to bridge)
    const planet = scatter.planet, wood = planet && standStrength(planet) ? forestFields.get(planet)?.field : null;
    woodCharts.height = altitude;
    woodCharts.update(planet, camera, wood?.distances[0] < wood?.size ? wood.cells[0].data[19] % 2 : 0);   // (packStand in stand-age.js)
  }

  refresh(scatter, rocks, camera, altitude) {
    const { planet, shrubField: field } = scatter;
    const desc = planet?.terrainMaterial?.userData?.wgslWorld;
    if (!desc || altitude > 620 || field.planet !== planet) {
      if (this.desc) this.clear();
      return;
    }
    const stones = rocks.planet === planet ? rocks.groundContacts : null;
    const forest = forestFields.get(planet);
    const woodland = this.localBed && (planet.type === 'lush' || planet.type === 'ocean') && forest;
    // The bed is laid once what can be worked out ahead of it is there: all of it in one frame
    // is a halt in the middle of a descent. Close to the ground it is not waited for.
    const live = woodland && altitude < 85 && (this.grove || altitude < 45 || !!this.incoming?.prepared);
    const scars = vegetationDisturbance.scars;
    const damage = scars.reduce((s, scar) => scar.fell > .5 ? s*31 + scar.seed + 1 : s, 0);
    const ready = !!forest?.field.cells.length;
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
    }
    const descending = !reset && this.lastHeight - altitude > .5;
    this.lastHeight = altitude;
    // Keep partial work through level flight and small terrain oscillations.
    // Leaving the chart, changing planets or publishing the bed clears it.
    if (!woodland) this.incoming = null;
    else if (!live && (altitude < 220 || descending)) {
      const bed = this.incoming ??= new Grove();
      // The tangent chart already exists at 620 m. Take short idle slices
      // on approach, but never wait for one before publishing live contacts.
      if (altitude < 220) bed.prefetch(this, planet, camera, now + (altitude < 110 ? 1.6 : .65));
      if (descending && typeof requestIdleCallback === 'function') {
        (bed.approach ??= new THREE.Vector3()).copy(camera);
        if (!bed.queued) {
          bed.queued = true;
          requestIdleCallback(deadline => {
            bed.queued = false;
            if (this.incoming !== bed) return;
            const spare = Math.min(3, deadline.timeRemaining() - 2);
            if (spare > .5) bed.prefetch(this, planet, bed.approach, performance.now() + spare);
          });
        }
      }
    }
    if (!reset && !!live === !!this.grove && this.ready === ready && this.damage === damage &&
      this.eye.distanceToSquared(camera) < (live ? 10 : 24) ** 2 &&
      (now - this.updated < 250 || (this.revision === field.revision && this.rocks === rocks.contactRevision &&
       (!live || this.treeVersion === forest.field.revision) && this.camp === field.camp && this.site === field.site))) {
      if (live && altitude < 34) this.roots?.update(this.grove,camera,damage);
      else this.roots?.clear();
      return;
    }
    const pitch = live ? 128 : SIZE;
    const x = Math.round(camera.dot(this.u)*pitch)/pitch;
    const y = Math.round(camera.dot(this.v)*pitch)/pitch;
    const same = this.grove && this.ready === ready && this.damage === damage &&
      this.camp === field.camp && this.site === field.site && this.rocks === rocks.contactRevision &&
      this.x === x && this.y === y && this.treeVersion === forest?.field.revision;
    this.treeVersion = forest?.field.revision;
    this.updated = now;
    this.ready = ready;
    this.damage = damage;
    this.eye.copy(camera);
    this.revision = field.revision;
    this.rocks = rocks.contactRevision;
    this.camp = field.camp;
    this.site = field.site;
    this.x = x;
    this.y = y;
    // The original grass and scree squares keep their UVs. Close woods
    // use a third R8 square for the four local habitat channels.
    const layers = live ? 3 : this.map.image.height >= 2*SIZE || stones?.some(rock => rock.asset?.role === 'cliff') ? 2 : 1;
    if (this.map.image.height !== layers * SIZE) {
      this.map.image = { data: new Uint8Array(layers*SIZE*SIZE), width: SIZE, height: SIZE*layers };
    }
    this.map.image.data.fill(0, 0, 2*SIZE*SIZE);
    if (live) {
      if (!same) (this.grove ??= this.incoming ?? new Grove()).paint(this, field, forest, stones, camera);
      this.incoming = null;
      if (altitude < 34) (this.roots ??= new RootBanks()).update(this.grove,camera,damage);
      else this.roots?.clear();
    } else {
      this.roots?.clear();
      this.grove = null;
    }
    for (const cell of field.cells) {
      for (const {root, width, rank, angle} of roots(cell, field)) {
        const d = root.distanceTo(camera);
        if (d >= field.radius || excludedRoot(field.boxData, field.boxCount, local.copy(root).sub(field.origin), 1.1*width)) continue;
        const fade = 1 - THREE.MathUtils.smoothstep(d / field.radius, 0.62, 1);
        // (where the card has the rest of them, none thins out)
        if (field.handed ? fade <= 0 : rank >= fade) continue;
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
