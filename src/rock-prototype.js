// Locally generated exposures stay in the catalogue alongside the scans.
// Unavailable scan IDs use the same generator, in their own physical bounds.
import * as THREE from 'three';
import { makeRng } from './rng.js';
import { ROCKS } from './rock-catalog.js';
import { generateBlock } from './rock-block.js';
import { buildRockMaterial } from './rock-grain.js';
export { disposeRockMaterial } from './rock-grain.js';

const sizes = {
  stone: [1.12, .78, .92], boulder: [3.7, 2.46, 3.13], ledge: [6.8, 1.65, 4.3],
  cliff: [19, 13, 9.7], outcrop: [9, 6, 6.4], scatter: [1.3, .15, .95], snow: [3.4, 2.1, 3],
};
const registry = new Map(ROCKS.map(({ id, role }) => [id, role]));
export function localRock(id) {
  const role = registry.get(id);
  if (!sizes[role]) return null; // decaying logs, twigs etc. are separate scans
  const rand = makeRng('block-size:' + id);
  return { role, size: sizes[role].map(v => v * (.81 + .38 * rand())),
    mean: role === 'snow' ? [.57, .6, .64] : [.203, .185, .16] };
}

// Long axes are in the bedding plane. An individual planet has a related
// set of parent exposures and fallen blocks, seeded separately from scans.
export function exposures(planet, bedded) {
  const crust = planet.crust;
  if (!crust) return [];
  const family = bedded ? 'strata-' : 'joint-';
  const scale = .9 + .2 * crust.resistant;
  const vertical = bedded ? .7 + .28*(1 - crust.sediment) : 1 + .21*crust.strength;
  const mean = bedded ? [.255, .18, .122] : [.132, .125, .118];
  return ['outcrop', 'ledge', 'boulder'].map(role => {
    const id = family + role + '-' + planet.intSeed;
    const rng = makeRng(id);
    const size = sizes[role].map((v, i) => v * (.88 + .24*rng()) * (i === 1 ? vertical : scale));
    return { id, role, size, mean };
  });
}

// Keep CPU generation independent of placement. A cold landing can have
// both missing scans AND a full placement queue. Late results belong only
// to the original visit. On failure publish at most one sync build per tick.
export class BlockStream {
  constructor(ready) {
    this.ready = ready;
    this.jobs = new Map();
    this.disabled = typeof Worker === 'undefined';
  }

  enqueue(asset, bedded) {
    asset.procedural = true;
    asset.bedded = bedded;
    if (this.disabled) return this.ready.push(asset);
    this.jobs.set(asset.id, asset);
    try {
      if (!this.worker) {
        const url = new URL('./rock-block-worker.js', import.meta.url);
        url.search = new URL(import.meta.url).search;
        const worker = this.worker = new Worker(url, { type: 'module' });
        worker.onerror = worker.onmessageerror = e => {
          e.preventDefault();
          if (worker === this.worker) this.fail();
        };
        worker.onmessage = ({ data }) => {
          if (worker !== this.worker) return;
          const item = this.jobs.get(data.id);
          if (!item) return;
          this.jobs.delete(data.id);
          item.payload = data;
          this.ready.push(item);
        };
      }
      const { id, role, about } = asset;
      this.worker.postMessage({ asset: { id, role, about }, bedded });
    } catch { this.fail(); }
  }

  fail() {
    this.disabled = true;
    this.ready.push(...this.jobs.values());
    this.close();
  }

  close() {
    this.worker?.terminate();
    this.worker = null;
    this.jobs.clear();
  }
}

function unpack({ indices, attributes }) {
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  for (const { name, array, itemSize, normalized } of attributes) {
    geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize, normalized));
  }
  geometry.computeBoundingBox();
  return geometry;
}

export function buildPrototype(asset, bedded = asset.bedded) {
  const payload = asset.payload;
  const block = payload ? { about: payload.about, geometries: payload.levels.map(unpack) }
    : generateBlock(asset, bedded);
  asset.payload = null;
  const material = buildRockMaterial(asset, bedded, payload?.tile);
  return { ...block, material, dryColor: material.color.clone(), dryRoughness: material.roughness };
}
