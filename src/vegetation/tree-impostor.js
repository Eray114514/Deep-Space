// The pictures of a planet's trees (./tree-picture.js), as textures.
import * as THREE from '../../vendor/three.core.js';
import { bakePictures, pictureFrame, pictureSheet } from './tree-picture.js';
import { dropTexture, sendTexture } from './texture-feed.js';

export const STANDS = 12;              // trees a species may have, all stages together (one that serves three stages counts as three)
// Pictures are taken of the middle mesh. Its leaves, brought to the mean the
// far mesh shows, or a tree would brighten as it turns into its picture.
const PICTURED = 'mid', PICTURED_LIGHT = 0.91;

function texture(levels, width, height, colorSpace) {
  const made = new THREE.DataTexture(levels[0], width, height, THREE.RGBAFormat);
  made.mipmaps = levels.map((data, level) => ({ data, width: width >> level, height: height >> level }));
  made.colorSpace = colorSpace;
  made.wrapS = made.wrapT = THREE.ClampToEdgeWrapping;
  made.magFilter = THREE.LinearFilter;
  made.minFilter = THREE.LinearMipmapLinearFilter;
  made.generateMipmaps = false;
  return made;
}

// what a baker needs of a tree: plain data, that a worker can be sent
export const plainMesh = ({ attributes: { position, normal, uv, color }, index }) => ({
  position: position.array, normal: normal.array, uv: uv.array, color: color.array, index: index.array,
});

// (what stands in for pictures still being made: nothing at all)
const blank = texture([new Uint8Array(4)], 1, 1, THREE.NoColorSpace);
blank.needsUpdate = true;

// Hand `order` to the baker, off the main thread where there is one to hand
// it to; `done` gets what it made.
export function bake(job, order, done) {
  const worker = new Worker(new URL('./tree-picture-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => { worker.terminate(); done(data); };
  worker.onerror = (event) => { worker.terminate(); console.warn(`far trees: no ${job}`, event.message); };
  worker.postMessage({ job, order });
  return worker;
}

// Every tree of the roster has pictures of its own, but the youngest, which
// wear those of the half grown. `sets` says where they are and what they show
// (pictureFrame); `kinds`, by the entry that stands for a species, is what the
// shader finds the picture of one tree by (pictureStand in farflora-wgsl.js):
//
//   stages  how many individuals there are of the grown, half grown and young
//   stand   for each of those in turn, two vectors: the corner of its views in
//           the texture (uv) and its width and height over those the field
//           gives a tree of the species; the middle, the radius and the crown
//           of the pictured sphere, and how far its leaves are over the middle
//   size    of a tree's views in the texture (uv)
//   sphere  round all of them, what culls a tree
//
// The textures are blank until the baker is done.
export function treeImpostors(trees) {
  if (trees.impostors) return trees.impostors;
  const all = trees.entries || trees.species;
  const older = (entry) => (entry.stage === 'young' && all.find((other) => other.kind === entry.kind && other.stage === 'mid')) || entry;
  const entries = [...new Set(all.map(older))];
  const { width, height, corner, size } = pictureSheet(entries.length), meshes = entries.map((entry) => plainMesh(entry.geometries[PICTURED]));
  const order = { meshes, small: trees.atlas.userData.small, light: PICTURED_LIGHT };
  const made = trees.impostors = {
    color: blank, detail: blank, coming: null, worker: null, kinds: new Map(),
    sets: meshes.map((mesh, k) => {
      const [x0, y0] = corner(k);
      return { x0, y0, ...pictureFrame(mesh) };
    }),
  };
  for (const first of all) {
    if (!first.geometries.horizon) continue;
    const [w1, w2, h1, h2] = first.stageScale || [1, 1, 1, 1], stages = [0, 0, 0], stand = [];
    let far = 0;
    for (let bit = 0; bit < 3; bit++) for (const entry of all) {
      if (entry.kind !== first.kind || !(entry.stages === undefined || entry.stages >> bit & 1)) continue;
      const shown = older(entry), { x0, y0, ball, crownOffset } = made.sets[entries.indexOf(shown)];
      const wide = entry.width / shown.width / [1, w1, w2][bit], tall = entry.height / shown.height / [1, h1, h2][bit];
      stand.push(new THREE.Vector4(x0 / width, y0 / height, wide, tall), new THREE.Vector4(ball[0], ball[1], ball[2], crownOffset));
      stages[bit]++;
      far = Math.max(far, Math.abs(ball[0] * tall - stand[1].x) + ball[1] * Math.max(wide, tall));
    }
    if (stand.length > STANDS * 2) throw new Error(`${first.name}: more than ${STANDS} trees to a species`);
    while (stand.length < STANDS * 2) stand.push(new THREE.Vector4());
    made.kinds.set(first, { stages: new THREE.Vector3(...stages), stand, size: new THREE.Vector2(size / width, size / height),
      sphere: new THREE.Sphere(new THREE.Vector3(0, stand[1].x, 0), far) });
  }
  const wear = (levels) => {
    made.worker = null;
    if (trees.impostors !== made) return;
    made.coming = [THREE.SRGBColorSpace, THREE.NoColorSpace].map((space, k) => texture(levels.map((l) => l[k]), width, height, space));
    sendTexture(made.coming[0]);
    sendTexture(made.coming[1], { arrived: () => { [made.color, made.detail] = made.coming; made.coming = null; } });
  };
  if (typeof Worker === 'undefined') wear(bakePictures(order)); else made.worker = bake('pictures', order, wear);
  return made;
}

export function disposeTreeImpostors(trees) {
  const made = trees?.impostors;
  if (!made) return;
  made.worker?.terminate();
  for (const texture of [...made.coming || [], made.color, made.detail]) if (texture !== blank) { dropTexture(texture); texture.dispose(); }
  trees.impostors = null;
}
