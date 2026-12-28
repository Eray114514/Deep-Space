import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { binaryAsset } from '../../binary-asset.js';

// Built by tools/blender/explorer (export.py, then pack-explorer.mjs).
const FILE = '/assets/explorer/explorer.glb';
const NAMES = { position: 'position', _normal4: 'normal', uv: 'uv', _kind: 'kind', skinindex: 'skinIndex', skinweight: 'skinWeight' };

let loading;
/**
 * The pieces of the suit: { lower, arms, upper, pack, gloves: [left, right] },
 * and for all but the gloves the outline that casts the shadow, `lower-shade`
 * and so on, over the same vertices. Fetched once.
 */
export function explorerModel() {
  loading ||= (async () => {
    const bytes = await binaryAsset(FILE);
    const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
    const out = {};
    scene.traverse((node) => {
      if (!node.isMesh) return;
      if (node.name === 'glove') out.gloves = [glove(node.geometry, -1), glove(node.geometry, 1)];
      else out[node.name] = settle(node.geometry);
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

/** The right glove, or the left one from it. Its morphs are the fist and the pointing finger. */
function glove(source, side) {
  const g = new THREE.BufferGeometry(), a = source.attributes, n = a.position.count;
  const plain = (from) => {
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { out[i * 3] = from.getX(i) * side; out[i * 3 + 1] = from.getY(i); out[i * 3 + 2] = from.getZ(i); }
    return new THREE.BufferAttribute(out, 3);
  };
  const find = (name) => Object.entries(a).find(([key]) => key.toLowerCase() === name)[1];
  const index = source.index.array.slice();
  if (side < 0) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.setAttribute('position', plain(a.position));
  g.setAttribute('normal', plain(find('_normal4')));
  g.setAttribute('uv', a.uv);
  g.setAttribute('kind', find('_kind'));
  g.morphAttributes.position = [plain(find('_closed')), plain(find('_point'))];
  g.morphAttributes.normal = [plain(find('_closed_normal')), plain(find('_point_normal'))];
  return g;
}
