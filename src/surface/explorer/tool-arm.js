import * as THREE from 'three';
import { REST, STOWED, bend, layArm, restBones, sleeveBones, CUFF, PROJECTOR, PROJECTOR_ON } from './rig.js';
import { GloveBones, blend, toolPose } from './glove.js';

// An arm of the suit for a view that has no more of the body: a tool before the
// player's own eyes, or the handles of a parachute. A node says what its hand
// does there, in `userData.hand`:
//
//   side       -1 the left, 1 the right
//   open       { fingers, thumb } (toolPose in glove.js); and `closed`, with
//   pull       how far it has gone from the one to the other, 0 to 1
//   forearm    the way from the wrist to the elbow, and
//   upperArm   from there to the shoulder; or
//   shoulder   where that is, and `elbow` the way the elbow is out
//   worn       a thing on the forearm, its `matrix` kept there; it stands as its
//              `userData.rest` tells from the elbow, y back up the arm (rig.js, DEVICE)
//
// The node is where the glove is made: the fingers along its -z, y out of the
// back of the hand, the wrist at z = .022. The ways are told for a right hand,
// and a left one is its mirror image; the places are the node's own.

const V = THREE.Vector3, Q = THREE.Quaternion, WRIST = new V(0, 0, .022), HAND = new Q();
const shapes = new WeakMap(), crops = new WeakMap();
const known = (told) => { let p = shapes.get(told); if (!p) shapes.set(told, p = toolPose(told)); return p; };

/** What the fingers do now. */
export function shapeOf(out, { open, closed, pull = 0 }) {
  if (closed) return blend(out, known(open), known(closed), pull);
  out.set(known(open));
  return out;
}

/** Of the suit's two sleeves the one, from the glove to over the elbow. */
function cropped(source, i) {
  let pair = crops.get(source);
  if (!pair) crops.set(source, pair = []);
  if (pair[i]) return pair[i];
  const mine = new Set(sleeveBones(i)); if (!i) mine.add(PROJECTOR);
  const { index, attributes: { skinIndex: bone, skinWeight: weight } } = source, keep = new Uint8Array(bone.count);
  for (let v = 0; v < keep.length; v++) {
    let much = 0;
    for (let k = 0; k < 4; k++) if (mine.has(bone.getComponent(v, k))) much += weight.getComponent(v, k);
    keep[v] = much > .985 ? 1 : 0;    // (what is sewn to the side as well would be drawn out into rags)
  }
  const kept = [];
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    if (keep[a] && keep[b] && keep[c]) kept.push(a, b, c);
  }
  const g = pair[i] = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) g.setAttribute(name, attribute);
  g.setIndex(kept);
  return g;
}

export class ToolArm {
  constructor(node, { parts, suit, glove }) {
    const { hand } = node.userData, i = this.i = hand.side < 0 ? 0 : 1;
    this.node = node; this.hand = hand;
    this.fingers = new GloveBones(hand.side);
    this.bones = restBones.map(() => { const b = new THREE.Bone(); b.matrixAutoUpdate = b.matrixWorldAutoUpdate = false; return b; });
    this.skeleton = new THREE.Skeleton(this.bones, restBones.map((m) => m.clone().invert()));
    const part = (name, geometry, material) => {
      const mesh = new THREE.SkinnedMesh(geometry, material);
      mesh.name = `${name}-${i ? 'right' : 'left'}`;
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.layers.mask = node.layers.mask;
      node.add(mesh);
      return mesh;
    };
    this.glove = part('tool-glove', parts.gloves.near[i], glove);
    this.fingers.bind(this.glove);
    this.sleeve = part('tool-sleeve', cropped(parts.arms, i), suit);
    this.sleeve.bindMode = THREE.DetachedBindMode;
    this.sleeve.bind(this.skeleton, new THREE.Matrix4());
    this.shown = -1;
    this.elbow = new V(); this.shoulder = new V();
    const [over, upper] = sleeveBones(i);
    this.stretch = 1;
    this.put = (k, p, q) => this.bones[k].matrixWorld.compose(p, q, _s.set(1, k === over || k === upper ? this.stretch : 1, 1));
    if (!hand.shoulder) {
      const own = (v) => _a.fromArray(v).normalize().setX(_a.x * hand.side);
      this.elbow.copy(WRIST).addScaledVector(own(hand.forearm), REST.fore);
      this.shoulder.copy(this.elbow).addScaledVector(own(hand.upperArm), REST.upper);
      this._lay();
    }
  }

  update() {
    const { hand } = this, pull = hand.closed ? hand.pull || 0 : 0;
    if (Math.abs(pull - this.shown) > 1e-3) {
      this.shown = pull;
      this.fingers.set(shapeOf(this.fingers.pose, hand));
    }
    if (hand.shoulder) {
      this.shoulder.copy(hand.shoulder);
      const far = this.shoulder.distanceTo(WRIST), reach = (REST.upper + REST.fore) * .998;
      if (far < reach) bend(this.shoulder, WRIST, REST.upper, REST.fore, hand.elbow, this.elbow, _b);
      // where an arm is too short for it, the part nobody sees whole gives
      else this.elbow.copy(WRIST).lerp(this.shoulder, REST.fore / far);
      this.stretch = Math.max(1, (far - REST.fore) / REST.upper);
      this._lay();
    }
  }

  _lay() {
    layArm(this.put, this.i, WRIST, HAND, this.elbow, this.shoulder);
    if (!this.i) this.bones[PROJECTOR].matrixWorld.copy(this.bones[PROJECTOR_ON].matrixWorld).multiply(_m.makeTranslation(STOWED));
    const { worn } = this.hand;
    if (worn) { worn.matrix.multiplyMatrices(this.bones[CUFF + 8 * this.i].matrixWorld, worn.userData.rest); worn.matrixWorldNeedsUpdate = true; }
    this.fingers.sleeve(_a.subVectors(this.elbow, WRIST).normalize());
  }

  dispose() {
    this.node.remove(this.glove, this.sleeve);
    this.fingers.skeleton.dispose();
    this.skeleton.dispose();
  }
}

const _s = new V(), _m = new THREE.Matrix4(), _a = new V(), _b = new V();
