import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { binaryAsset } from '../../binary-asset.js';

// Built by tools/blender/explorer (export.py, then pack-explorer.mjs).
const FILE = '/assets/explorer/explorer.glb';
const NAMES = { position: 'position', _normal4: 'normal', uv: 'uv', _kind: 'kind', skinindex: 'skinIndex', skinweight: 'skinWeight' };

let loading;
/** The three pieces of the suit: { lower, arms, upper }. Fetched once. */
export function explorerModel() {
  loading ||= (async () => {
    const bytes = await binaryAsset(FILE);
    const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
    const out = {};
    scene.traverse((node) => { if (node.isMesh) out[node.name] = settle(node.geometry); });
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
