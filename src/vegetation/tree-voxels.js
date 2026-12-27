// The plants of a planet as voxels: what is drawn of them past their meshes, out to
// the horizon and into the shadow maps (webgpu/world/plant-voxels.js draws them).
//
// Every plant of the roster is baked from its nearest mesh, by several threads and
// those first of which there are most in sight. Of each species one is baked in the
// rough before anything else, a twentieth of the work: a fir wood is one of firs from
// its first second. Until a plant is there another of its species stands in for it.
import * as THREE from '../../vendor/three.core.js';
import { barkLibrary } from './bark-library.js';
import { STANDS, plainMesh } from './tree-impostor.js';
import { pictureFrame } from './tree-picture.js';
import { LEVEL_LIGHT } from './stand-tone.js';
import { isConifer } from './tree-country.js';
import { TREE_LOD } from './tree-lod.js';

// Metres from which on a tree of TREE_LOD.ref is drawn from voxels
export const VOXELS_FROM = 160;
// Metres to its finest voxel, as wide as a pixel or two there; and to that of a shrub
const FINEST = 0.25, FINEST_SHRUB = 0.12;
// how much wider the voxels of a plant in the rough are
const ROUGH = 4;
// what the scan of its bark makes of the wood's own colour (fs of the pictures in farflora-wgsl.js)
const BARK = 0.8;
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const hands = () => Math.min(5, Math.max(1, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 4)));

/**
 * @param rosters  [{ entries, atlas, shrub, storey }]: plants as treeEntries has them, any number of kinds;
 *                 `storey` how high the canopy round a kind stands over its own height
 * @param fine     how many pixels a voxel may be wide (1.2 cannot be told from 1, and is a quarter less to draw)
 * @returns the set. `kinds`, by the entry that stands for a species, is what treeImpostors has there; `standsOf` which
 *          voxels each of its plants is drawn from now; `see` tells it how many of a species are in sight (and `near`, on
 *          the species, that there may be some close by), and `start` has what is wanted baked
 */
export function treeVoxels(rosters, { fine = 1.2 } = {}) {
  const packs = [], kinds = new Map(), workers = new Set(), waiting = new Set();
  const set = { packs, kinds, fine, screen: null, revision: 0, failed: false, baked: { plants: 0, kept: 0, ms: 0, bytes: 0, began: performance.now(), took: 0 } };
  for (const { entries, atlas, shrub = false, storey = () => 1 } of rosters) {
    const own = new Map(entries.map((entry) => {
      const mean = atlas.userData.cellMean?.[entry.slot] ?? [1, 1, 1], light = shrub ? 1 : LEVEL_LIGHT.near;
      const pack = { index: packs.length, entry, atlas, shrub, species: null, lead: false, rough: false, whole: false, baked: null, there: false,
        look: { paint: [0, 0, 0], open: (entry.leafOpen ?? 1) / light / Math.max(1e-3, luma(...mean)), storey: storey(entry.kind), scrub: shrub,
          bend: shrub ? 0 : Math.min(1.8, Math.max(0.6, 0.012 * entry.height / Math.max(0.05, entry.trunkRadius || 0.3))) } };
      paint(pack); packs.push(pack); waiting.add(pack); return [entry, pack];
    }));
    for (const first of entries) {
      if (!first.geometries.horizon) continue;
      const [w1, w2, h1, h2] = first.stageScale || [1, 1, 1, 1], stages = [0, 0, 0], plants = [], stand = []; let far = 0;
      for (let stage = 0; stage < 3; stage++) for (const entry of entries) {
        if (entry.kind !== first.kind || !(entry.stages === undefined || entry.stages >> stage & 1)) continue;
        const wide = 1 / [1, w1, w2][stage], tall = 1 / [1, h1, h2][stage], { ball, crownOffset } = own.get(entry).frame ??= pictureFrame(plainMesh(entry.geometries.mid));
        plants.push({ pack: own.get(entry), stage, wide, tall }); stages[stage]++;
        stand.push(new THREE.Vector4(0, 0, wide, tall), new THREE.Vector4(ball[0], ball[1], ball[2], crownOffset));
        far = Math.max(far, Math.abs(ball[0] * tall - stand[1].x) + ball[1] * Math.max(wide, tall));
      }
      if (plants.length > STANDS) throw new Error(`${first.name}: more than ${STANDS} trees to a species`);
      while (stand.length < STANDS * 2) stand.push(new THREE.Vector4());
      const species = { stages: new THREE.Vector3(...stages), stand, size: new THREE.Vector2(), sphere: new THREE.Sphere(new THREE.Vector3(0, stand[1].x, 0), far), plants, seen: 0 };
      plants[0].pack.lead = true; for (const { pack } of plants) pack.species = species; kinds.set(first, species);
    }
  }

  // What a plant's turn goes by. The first of every species in the rough, then the first of those in sight in full,
  // then the others of those; and the first of the species that there are elsewhere.
  const need = ({ lead, rough, species, shrub }) => {
    const seen = (species?.seen ?? 0) + Number(Boolean(species?.near)); if (!lead) return seen;
    return rough ? (seen ? 1e9 + seen : 0.5) : 3e9 - 1e9 * Number(shrub) + seen;
  };
  const next = () => {
    let best = null, most = 0; for (const pack of waiting) { const now = need(pack); if (now > most) { most = now; best = pack; } }
    if (!best) return null; if (best.lead && !best.rough) { best.rough = true; return { pack: best, rough: true }; }
    waiting.delete(best); return { pack: best, rough: false };
  };
  const hire = () => {
    while (workers.size < hands()) {
      const first = next(); if (!first) return;
      const worker = new Worker(new URL('./tree-voxel-worker.js', import.meta.url), { type: 'module' }); workers.add(worker);
      const order = ({ pack: { index, entry, atlas, shrub }, rough }) => worker.postMessage({ id: index, rough, mesh: plainMesh(entry.geometries.near), leaves: atlas.userData.small,
        options: { size: (rough ? ROUGH : 1) * (shrub ? FINEST_SHRUB : FINEST * Math.min(TREE_LOD.max, Math.max(TREE_LOD.min, entry.height / TREE_LOD.ref))) } });
      worker.onmessage = ({ data: { id, baked, kept, ms, rough } }) => {
        // (one in the rough that comes after all of it is of no more use)
        if (packs[id].entry.solid) fillWalls(baked, packs[id].entry);
        if (!rough) packs[id].whole = true; if (!rough || !packs[id].whole) packs[id].baked = baked; const { baked: sum } = set; sum.plants++; sum.kept += Number(kept); sum.ms += ms; sum.bytes += baked.records.byteLength; sum.took = performance.now() - sum.began;
        const more = next(); if (more) order(more); else { worker.terminate(); workers.delete(worker); }
      };
      worker.onerror = (event) => { event.preventDefault?.(); console.warn('far trees: no voxels', event.message); set.failed = true; stop(); };
      order(first);
    }
  };
  const stop = () => { for (const worker of workers) worker.terminate(); workers.clear(); waiting.clear(); };

  return Object.assign(set, {
    see(species, trees) { species.seen = trees; },
    // Of each plant of the species, those of its first stage first: whose voxels, and how much wider and higher they are
    // drawn than its matrix says. As long as there is nothing of that species, those of the one nearest to it in height, a conifer for a conifer.
    standsOf({ plants }) {
      const { entry: like, shrub } = plants[0].pack, off = ({ entry }) => Math.abs(Math.log(entry.height / like.height)) + 9 * Number(!shrub && isConifer(entry.kind) !== isConifer(like.kind));
      const own = plants.filter(({ pack }) => pack.there), there = own.length ? own : packs.filter((p) => p.there && p.shrub === shrub).sort((a, b) => off(a) - off(b)).slice(0, 1).map((pack) => ({ pack }));
      if (!there.length) return there;
      return plants.map(({ pack, stage, wide, tall }) => {
        const shown = pack.there ? pack : (there.find((other) => other.stage === stage) ?? there[0]).pack;
        return { pack: shown.index, wide: wide * pack.entry.width / shown.entry.width, tall: tall * pack.entry.height / shown.entry.height };
      });
    },
    start: hire,
    dispose() { stop(); set.release?.(); set.release = null; },
  });
}

// A voxel is told how much of its side is covered by the mean of what is seen of it along x and along z. That is right
// for leaves, and for a twig; of a bole wider than some voxels it holds a piece of wall, all there one way and nothing
// the other: drawn at half its size, and the meadow showed through a bottle tree. Of wood whose normals agree it is the whole.
const WALL = 0.55, BATCH = 64;
export function fillWalls({ levels, records }, { trunkRadius }) {
  for (const { size, batches, first } of levels) if (size < 2 * trunkRadius) for (let b = first; b < first + batches; b++) for (let i = 0; i < BATCH; i++) {
    const at = (b * 2 * BATCH + i) * 2 + 1, told = records[at]; if (!told || told >>> 12 & 15 || (records[at + 2 * BATCH] & 31) / 31 < WALL) continue;
    records[at] = told & ~63 | Math.min(63, 2 * (told & 63));
  }
}

// The hue of a plant's bark comes with its scan. Says whether it has changed.
export function paint({ entry, look }) {
  const { x, y, z } = barkLibrary.mean.value[entry.barkLayer ?? 0], k = BARK / Math.max(luma(x, y, z), 1e-3), now = [x * k, y * k, z * k];
  if (now.every((v, i) => v === look.paint[i])) return false;
  look.paint = now; return true;
}
