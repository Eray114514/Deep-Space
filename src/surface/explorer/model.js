import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { binaryAsset } from '../../binary-asset.js';
import { gloveModel } from './glove.js';

// Built by tools/blender/explorer (export.py, then pack-explorer.mjs).
const FILE = '/assets/explorer/explorer.glb';
const NAMES = { position: 'position', _normal4: 'normal', uv: 'uv', _kind: 'kind', _fold: 'fold', skinindex: 'skinIndex', skinweight: 'skinWeight' };

let loading;
/**
 * The pieces of the suit: { lower, arms, upper, pack }, for each what is drawn
 * from afar, `lower-far` and so on, over the same vertices, and the outline that
 * casts the shadow, `lower-shade`, held a little under them; and the gloves:
 * { near, far, shade }, a left and a right of each; and `jets`, the mouths of
 * its nozzles. Fetched once.
 */
export function explorerModel() {
  loading ||= (async () => {
    const [bytes, gloves] = await Promise.all([binaryAsset(FILE), gloveModel()]);
    const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
    const out = { gloves, jets: [] };
    scene.traverse((node) => {
      const { name, bone, radius } = node.userData;
      if (node.isMesh) { if (node.name !== 'glove') out[node.name] = node.name.endsWith('-shade') ? drawnIn(settle(node.geometry)) : settle(node.geometry); } else if (bone) out.jets.push({ name, bone, radius, position: node.position, quaternion: node.quaternion });
    });
    return out;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

function settle(source) {
  const g = new THREE.BufferGeometry();
  g.setIndex(source.index);
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const to = NAMES[name.toLowerCase()];
    if (to) g.setAttribute(to, attribute);
  }
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, .95, 0), 1.3);
  return g;
}

// The outline is within some millimetres of the suit, on either side: held
// that far under it, no flat of it lays a shadow on what it stands for.
const INSET = .0035;
function drawnIn(geometry) {
  const from = geometry.index.array, { position, normal } = geometry.attributes, to = new Map(), out = new THREE.BufferGeometry();
  const index = from.map((i) => { if (!to.has(i)) to.set(i, to.size); return to.get(i); });
  for (const [name, a] of Object.entries(geometry.attributes)) {
    const array = new a.array.constructor(to.size * a.itemSize);
    for (const [i, k] of to) for (let c = 0; c < a.itemSize; c++) array[k * a.itemSize + c] = a.array[(a.data ? i * a.data.stride + a.offset : i * a.itemSize) + c];
    out.setAttribute(name, new THREE.BufferAttribute(array, a.itemSize, a.normalized));
  }
  for (const [i, k] of to) out.attributes.position.setXYZ(k, position.getX(i) - normal.getX(i) * INSET, position.getY(i) - normal.getY(i) * INSET, position.getZ(i) - normal.getZ(i) * INSET);
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.boundingSphere = geometry.boundingSphere;
  return out;
}
