// Inspect real, already-instanced inputs. Do not write any files derived
// from local scans. Vertex positions alone do not describe swaying leaves.
import { readdir, readFile } from 'node:fs/promises';
import { BufferGeometry, Color } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildTreeSpecies, disposeTreeSpecies, treeEntries } from '../src/vegetation/tree-species.js';
import { bakeClusters } from './bake-virtual-geometry.js';
import { clusterCandidate } from '../src/geometry-clusters.js';

async function inspect(name, g, cuts) {
  const { triangles, coarse, clusters, bytes } = await bakeClusters(g);
  return { name, triangles, clusters, coarse, existing: cuts.join('/'),
    extraKB: Math.ceil(bytes.length/1024),
    rigidCandidate: clusterCandidate({ isMesh: true, geometry: g }) };
}

const palette = {
  canopy: new Color(.18,.34,.14), canopy2: new Color(.14,.28,.16), trunk: new Color(.24,.16,.11),
};
const trees = buildTreeSpecies({ seed: 'LOD-CHECK-lush', intSeed: 42421, type: 'lush' }, palette);
const rows = [];
try {
  function wood(g) {
    const indices = [], uv = g.attributes.uv;
    for (let i = 0; i < g.index.count; i += 3) {
      const a = g.index.getX(i);
      if (uv.getX(a) < 0) indices.push(a, g.index.getX(i+1), g.index.getX(i+2));
    }
    const result = new BufferGeometry();
    result.setAttribute('position',g.attributes.position);
    result.setIndex(indices);
    return result;
  }
  const seen = new Set();
  for (const tree of treeEntries(trees)) {
    if (seen.has(tree.name)) continue;
    seen.add(tree.name);
    const [near, mid, far] = ['near','mid','far'].map(key => wood(tree.geometries[key]));
    rows.push(await inspect(tree.name, near, [mid.index.count/3, far.index.count/3]));
  }
} finally {
  disposeTreeSpecies(trees);
}
const dir = new URL('../assets/fab/rock/', import.meta.url);
const loader = new GLTFLoader().register(parser => ({
  name: 'geometry-only',
  beforeRoot() {
    for (const mesh of parser.json.meshes) {
      for (const primitive of mesh.primitives) delete primitive.material;
    }
  },
}));
for (const name of await readdir(dir).catch(() => [])) {
  if (!/^(coastal_cliff|volcanic_rock_ledge|tundra_boulder|sandstone_cliff|coastal_crag)\..*glb$/.test(name)) continue;
  const bytes = await readFile(new URL(name,dir));
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset+bytes.length), '');
  const meshes = [];
  scene.traverse(m => { if (m.isMesh) meshes.push(m.geometry); });
  rows.push(await inspect(name.split('.')[0], meshes[0], meshes.slice(1).map(g => g.index.count/3)));
}
console.table(rows);
