// The canopy a planet's far woods wear (./canopy-tile.js), as a texture: baked
// from its own trees once they are grown, in a worker. Until then, and on a
// world without trees, the ground gets the mean of such a canopy.
import * as THREE from '../../vendor/three.core.js';
import { CANOPY, WOODS, bakeCanopy } from './canopy-tile.js';
import { bake, plainMesh } from './tree-impostor.js';

export { CANOPY };

function texture(texels, size) {
  const made = new THREE.DataArrayTexture(texels, size, size, WOODS.length * 2);
  made.name = 'canopy from overhead';
  made.wrapS = made.wrapT = THREE.RepeatWrapping;
  made.magFilter = THREE.LinearFilter;
  made.minFilter = THREE.LinearMipmapLinearFilter;
  made.generateMipmaps = size > 1;
  made.needsUpdate = true;
  return made;
}
const MEAN = texture(new Uint8Array(WOODS.flatMap(() => [82, 80, 86, 140, 128, 128, 108, 128])), 1);

export const canopyTile = (planet) => planet?.flora?.trees?.canopy?.map ?? MEAN;

// what the bake needs to know of a planet's trees, all of it plain data
function order(planet, trees) {
  const { crown, crownRain } = planet.floraPal;
  return {
    seed: planet.seed, small: trees.atlas.userData.small, kinds: trees.kinds.map((kind) => kind && { share: kind.share }),
    means: [crown, crownRain || crown].map((colour) => colour.toArray()),
    entries: trees.entries.map(({ kind, stages, variants, geometries }) => ({ kind, stages, variants, mesh: plainMesh(geometries.far) })),
  };
}

// (without a worker, in Node, whoever needs the texels bakes them)
export const bakeCanopyNow = (planet) => bakeCanopy(order(planet, planet.flora.trees));

export function growCanopy(planet) {
  const trees = planet?.flora?.trees;
  if (!trees?.entries?.length || !planet.floraPal?.crown || trees.canopy || typeof Worker === 'undefined') return;
  const canopy = trees.canopy = { map: null, worker: null };
  canopy.worker = bake('canopy', order(planet, trees), (texels) => {
    canopy.worker = null;
    if (trees.canopy === canopy) canopy.map = texture(texels, CANOPY.size);
  });
}

export function disposeCanopy(trees) {
  trees?.canopy?.worker?.terminate();
  trees?.canopy?.map?.dispose();
  if (trees) trees.canopy = null;
}
