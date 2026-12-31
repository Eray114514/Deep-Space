import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { binaryAsset, loadImage } from '../../binary-asset.js';

// The gloves, and the bones that bend them. Built by tools/blender/explorer
// (gloves.py, then pack-gloves.mjs); the table of joints is the one of hand.py.
// A right hand in metres: fingers along -z, y out of its back, thumb toward -x.

const V = THREE.Vector3, Q = THREE.Quaternion;
const FOLDER = '/assets/explorer/';
const FINGERS = [
  { base: [-.0334, -.0024, -.0865], bones: [.0494, .0291, .0260], rest: [.075, .20, .30, .18] },
  { base: [-.0108, .0014, -.0895], bones: [.0514, .0314, .0262], rest: [.012, .22, .32, .19] },
  { base: [.0114, -.0006, -.0860], bones: [.0476, .0296, .0256], rest: [-.050, .25, .34, .20] },
  { base: [.0320, -.0064, -.0772], bones: [.0372, .0222, .0230], rest: [-.135, .28, .34, .20] },
];
const THUMB = { base: [-.0218, -.0095, -.0075], bones: [.0445, .0338, .0296] };
// the palm; for each joint one bone that turns half as far and one that turns
// with it; and the same for the forearm, which has the end of the sleeve
const SMALL = .92;                            // of the size the table is told in
const JOINTS = 33, WRIST = new V(0, 0, .022);

// A pose: for each finger how far it is spread and its three bends, then the
// way each bone of the thumb goes and the way its nail looks.
const pose = (fingers, thumb) => new Float32Array([...fingers.flat(), ...thumb.flat()]);
const REST = pose(FINGERS.map((f) => f.rest), [[-.655, -.36, -.665], [-.44, -.40, -.80], [-.29, -.41, -.865], [-.80, .56, -.10]]);
export const POSES = {
  open: pose([[.10, .02, .07, .05], [.02, .04, .08, .06], [-.06, .06, .10, .07], [-.17, .08, .12, .08]], [[-.72, -.30, -.62], [-.62, -.30, -.72], [-.55, -.26, -.79], [-.74, .64, -.10]]),
  // hanging: each a little more bent than the last, and none quite like another
  loose: pose([[.055, .30, .42, .24], [.010, .42, .52, .28], [-.040, .50, .58, .31], [-.105, .52, .55, .32]], [[-.52, -.24, -.82], [-.24, -.24, -.94], [-.10, -.30, -.95], [-.86, .44, .04]]),
  fist: pose([[.03, 1.39, 1.777, .945], [.006, 1.44, 1.745, .92], [-.022, 1.49, 1.704, .883], [-.06, 1.50, 1.662, .79]], [[-.518, -.627, -.582], [-.096, -.683, -.724], [.422, -.572, -.704], [-.987, -.029, .159]]),
  point: pose([[.02, .02, .07, .05], [.006, 1.36, 1.745, .92], [-.022, 1.45, 1.704, .883], [-.06, 1.50, 1.662, .79]], [[-.248, -.441, -.863], [.054, -.536, -.842], [.065, -.539, -.84], [-.955, .218, -.2]]),
  // Round what they hold, each bone on it: the car's yoke, the ship's stick with the
  // thumb across its near side, and over the bar of the throttle.
  wheel: pose([[.05, .34, 1.04, .628], [.012, .68, .767, .48], [-.03, .72, .83, .542], [-.075, .74, .935, .641]], [[-.498, -.388, -.776], [-.255, -.656, -.71], [-.104, -.768, -.632], [-.72, .619, -.314]]),
  stick: pose([[.05, .86, .998, 1.137], [.012, 1.05, 1.095, .768], [-.03, .94, 1.04, .777], [-.075, .85, .874, .589]], [[-.781, -.594, -.194], [-.401, -.656, -.64], [-.34, -.647, -.683], [-.798, -.092, .595]]),
  bar: pose([[.05, .28, 1.061, .616], [.012, .54, .872, .504], [-.03, .46, .86, .50], [-.075, .40, .82, .48]], [[-.398, -.262, -.88], [-.418, -.238, -.877], [-.481, -.162, -.861], [-.652, .751, .107]]),
  // a loop of webbing or a small handle
  handle: pose([[.05, .74, 1.10, .62], [.010, .82, 1.16, .66], [-.030, .88, 1.16, .66], [-.085, .94, 1.08, .62]], [[-.58, -.62, -.53], [.02, -.80, -.60], [.42, -.70, -.58], [-.90, -.20, .20]]),
  // a line under a load: shut all the way round it, the thumb down over the fingers
  // (every bone lies on one of 21 mm that goes aslant across the palm)
  line: pose([[.03, .86, 1.83, .62], [.006, 1.21, 1.63, .88], [-.022, 1.26, 1.54, .88], [-.05, 1.00, 1.50, .52]], [[-.33, -.75, -.57], [.13, -.71, -.69], [.09, -.13, -.99], [-.72, -.60, .34]]),
  // the edge of a board across the roots of the fingers: they are flat under it, the thumb over the top
  edge: pose([[.04, 1.30, .34, .12], [.010, 1.36, .30, .12], [-.025, 1.36, .32, .12], [-.065, 1.30, .36, .14]], [[-.30, -.74, -.60], [-.12, -.90, -.42], [.02, -.95, -.30], [-.86, .20, .46]]),
  // through the water: the fingers together and a little hollow
  paddle: pose([[-.010, .10, .16, .08], [.000, .13, .17, .08], [.006, .13, .17, .08], [.020, .12, .18, .09]], [[-.52, -.40, -.755], [-.20, -.34, -.92], [-.10, -.26, -.96], [-.72, .66, -.05]]),
};

// A hand on a tool is told as { fingers: [three bends and the spread], thumb: [the
// way of each bone] }, see weapons/viewmodel-kit.js. The nail is away from where
// the thumb goes as it bends.
export function toolPose({ fingers, thumb }) {
  const way = thumb.map((v) => new V(...v).normalize()), nail = new V(-.72, .69, 0), over = way[2].clone().sub(way[0]);
  if (over.length() > .12) nail.multiplyScalar(.25).sub(over.normalize());
  return pose(fingers.map(([a, b, c, spread = 0]) => [spread, a, b, c]), [...way, nail].map((v) => v.toArray()));
}

export function blend(out, a, b, t) { for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * t; return out; }

const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1), HALF = Array.from({ length: 5 }, () => [new Q(), new Q(), new Q()]);
const _x = new V(), _y = new V(), _z = new V(), _q = new Q(), _r = new Q(), _p = new V(), _m = new THREE.Matrix4(), _one = new V(1, 1, 1);

/** Where the joints of a pose are, and how its bones are turned. */
class Joints {
  constructor() {
    this.at = Array.from({ length: 5 }, () => [new V(), new V(), new V(), new V()]);
    this.turn = Array.from({ length: 5 }, () => [new Q(), new Q(), new Q()]);
  }

  set(pose) {
    for (let d = 0; d < 5; d++) {
      const { base, bones } = FINGERS[d] || THUMB, at = this.at[d], turn = this.turn[d];
      at[0].fromArray(base).multiplyScalar(SMALL);
      for (let k = 0; k < 3; k++) {
        const q = turn[k];
        if (d < 4) {
          if (k) q.copy(turn[k - 1]); else q.setFromAxisAngle(Y, pose[d * 4]);
          q.multiply(_q.setFromAxisAngle(X, -pose[d * 4 + k + 1]));
        } else {
          _z.fromArray(pose, 16 + k * 3).normalize().negate();
          _y.fromArray(pose, 25); _y.addScaledVector(_z, -_y.dot(_z)).normalize();
          _x.crossVectors(_y, _z);
          q.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
        }
        at[k + 1].set(0, 0, -bones[k] * SMALL).applyQuaternion(q).add(at[k]);
      }
    }
    return this;
  }
}
const rest = new Joints().set(REST), away = rest.turn.map((d) => d.map((q) => q.clone().invert()));

/** Lays a pose on the bones: each matrix takes the glove as it was made to where it is now. */
export function lay(joints, out, side = 1) {
  const put = (i, at, q, from) => {
    _p.copy(from).applyQuaternion(q).negate().add(at);
    if (side < 0) { _p.x = -_p.x; _r.set(q.x, -q.y, -q.z, q.w); } else _r.copy(q);
    out[i].compose(_p, _r, _one);
  };
  out[0].identity();
  for (let d = 0; d < 5; d++) for (let k = 0; k < 3; k++) {
    const b = 1 + d * 6 + k * 2, turned = HALF[d][k].multiplyQuaternions(joints.turn[d][k], away[d][k]);
    put(b + 1, joints.at[d][k], turned, rest.at[d][k]);
    _q.identity(); if (k) _q.copy(HALF[d][k - 1]);
    put(b, joints.at[d][k], _q.slerp(turned, .5), rest.at[d][k]);
  }
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const LOOSE = .46, LEATHER = 10;              // the curl of a hand that hangs

/** How far a hand is closed, from open to a fist: the little finger goes before the first. */
export function curled(out, curl) {
  const c = Math.min(1, Math.max(0, curl));
  if (c <= LOOSE) return blend(out, POSES.open, POSES.loose, c / LOOSE);
  const t = (c - LOOSE) / (1 - LOOSE);
  for (let i = 0; i < out.length; i++) {
    const late = i < 16 ? .24 - .08 * (i >> 2) : .30;
    const k = smooth(late * .8, .76 + late, t);
    out[i] = POSES.loose[i] + (POSES.fist[i] - POSES.loose[i]) * k;
  }
  return out;
}

/** One hand's bones. They belong to the glove and not to the scene. */
export class GloveBones {
  constructor(side) {
    this.side = side;
    this.pose = new Float32Array(28);
    this.joints = new Joints();
    this.bones = Array.from({ length: JOINTS }, () => { const b = new THREE.Bone(); b.matrixAutoUpdate = b.matrixWorldAutoUpdate = false; return b; });
    this.skeleton = new THREE.Skeleton(this.bones, this.bones.map(() => new THREE.Matrix4()));
    this.matrices = this.bones.map((b) => b.matrixWorld);
    this.set(POSES.loose);
    this.sleeve(Z);
  }

  set(pose) {
    if (pose !== this.pose) this.pose.set(pose);
    lay(this.joints.set(this.pose), this.matrices, this.side);
  }

  /** `way` is where the forearm goes from the wrist, as the hand sees it. */
  sleeve(way) {
    _q.setFromUnitVectors(Z, way);
    _p.copy(WRIST).applyQuaternion(_q).negate().add(WRIST);
    this.matrices[32].compose(_p, _q, _one);
    _q.slerp(_r.identity(), .5);
    _p.copy(WRIST).applyQuaternion(_q).negate().add(WRIST);
    this.matrices[31].compose(_p, _q, _one);
  }

  bind(mesh) {
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.bind(this.skeleton, new THREE.Matrix4());
  }
}

/** The tip of the finger that points, and the way it points, from where the glove is made. */
export function pointing() {
  const j = new Joints().set(POSES.point), [, , a, b] = j.at[0], along = b.clone().sub(a).normalize();
  return { tip: b.clone().addScaledVector(along, .0012), along };
}

let loading, pictures;
/** { near: [left, right], far, shade } of the geometry, fetched once. */
export function gloveModel() {
  loading ||= (async () => {
    const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(await binaryAsset(FOLDER + 'gloves.glb'), '');
    const found = {};
    scene.traverse((node) => { if (node.isMesh) found[node.name] = node.geometry; });
    return Object.fromEntries(Object.entries(found).map(([name, g]) => [name, [glove(g, -1), glove(g, 1)]]));
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

function glove(source, side) {
  const g = new THREE.BufferGeometry(), a = Object.fromEntries(Object.entries(source.attributes).map(([k, v]) => [k.toLowerCase(), v])), n = a.position.count;
  const plain = (from) => {
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { out[i * 3] = from.getX(i) * side; out[i * 3 + 1] = from.getY(i); out[i * 3 + 2] = from.getZ(i); }
    return new THREE.BufferAttribute(out, 3);
  };
  const index = source.index.array.slice();
  if (side < 0) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.setAttribute('position', plain(a.position));
  g.setAttribute('normal', plain(a._normal4));
  g.setAttribute('uv', a.uv);
  // (the suit's shader asks each vertex what it is of: the pictures have the say here)
  g.setAttribute('kind', new THREE.BufferAttribute(new Uint8Array(n * 4).map((_, i) => (i % 4 ? i % 4 === 3 ? 255 : 0 : LEATHER)), 4, true));
  g.setAttribute('skinIndex', a.skinindex);
  g.setAttribute('skinWeight', a.skinweight);
  g.boundingSphere = new THREE.Sphere(new V(0, 0, -.08), .16);
  return g;
}

/**
 * What goes round the glove, in two pictures: its colour (as a square root)
 * with how open a place lies; and the way it leans, its roughness, and
 * whether it is cloth (under a half) or metal (over it).
 */
export function glovePictures() {
  if (pictures) return pictures;
  const make = (name, first) => {
    const t = new THREE.DataTexture(new Uint8Array(first), 1, 1);
    t.name = name;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  pictures = { colour: make('glove colour', [44, 47, 49, 255]), lean: make('glove lean', [128, 128, 150, 128]) };
  if (typeof document === 'undefined') return pictures;
  const read = async (name) => {
    const image = await loadImage(`${FOLDER}glove-${name}.webp`, { show: view => view.onFoot });
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.drawImage(image, 0, 0);
    return c.getImageData(0, 0, canvas.width, canvas.height);
  };
  Promise.all(['colour', 'lean', 'rest'].map(read)).then(([colour, lean, rest]) => {
    const { width, height } = colour, a = new Uint8Array(colour.data.buffer), b = new Uint8Array(lean.data.buffer), r = rest.data;
    for (let i = 0; i < a.length; i += 4) {
      a[i + 3] = r[i];
      b[i + 3] = Math.min(255, Math.max(0, 128 + (r[i + 1] - r[i + 2]) / 2));
    }
    for (const [t, data] of [[pictures.colour, a], [pictures.lean, b]]) {
      t.dispose();
      t.image = { data, width, height };
      t.needsUpdate = true;
    }
  }).catch((error) => console.warn('The gloves have no pictures', error));
  return pictures;
}
