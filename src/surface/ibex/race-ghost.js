// Those who ride along on bicycles, made of light: the suit and IBEX in one piece over one
// skeleton, shaped as ../race/forms.js has it for the board, so that the same light shows both
// (race-wgsl.js); and how such a skeleton is laid from what one of them does.
import * as THREE from 'three';
import { GloveBones, POSES } from '../explorer/glove.js';
import { explorerModel } from '../explorer/model.js';
import { STUFF } from '../explorer/suit-finish.js';
import { Pose, Rig } from '../explorer/rig.js';
import { Ibex, loadIbex } from './model.js';
import { Rider } from './rider.js';

const V = THREE.Vector3, { clamp } = THREE.MathUtils, HANDS = 35, SHINES = new Set(['visor', 'lamp', 'orange', 'signal', 'screen', 'lens', 'nozzle']), ONE = new V(1, 1, 1);
/** What of the bicycle moves by itself. */
const NODES = (bike) => [bike.root, bike.arm, bike.fork, ...bike.wheels, bike.seat, bike.shock, bike.rod, bike.coil, ...bike.cranks, ...bike.steps, ...bike.engines.map((e) => e.node)];
/** Bones more than the rig has: each hand as it is really turned, and what of the bicycle moves. */
export const EXTRA = 2 + 15;
const list = (values, size) => new THREE.BufferAttribute(new Float32Array(values), size);

let forms = null, kit = null;
/** { near, far }: as ghostForms of the board. Fetched once. */
export function bikeForms() {
  forms ||= Promise.all([explorerModel(), loadIbex()]).then(([parts, k]) => { kit = k; const bike = new Ibex(k); return { near: form(parts, bike, 'far', 'far'), far: form(parts, bike, 'shade', 'far') }; }); forms.catch(() => { forms = null; }); return forms;
}
function form(parts, bike, level, detail) {
  const at = [], out = [], part = [], bones = [], weights = [], index = [], _v = new V(), _n = new V();
  // only what is drawn of each, for the levels of the suit lie over the same points
  const add = (g, each) => { const to = new Map(), n = g.index ? g.index.count : g.attributes.position.count; for (let i = 0; i < n; i++) { const k = g.index ? g.index.array[i] : i; let j = to.get(k); if (j === undefined) { j = at.length / 3; to.set(k, j); each(k); } index.push(j); } };
  const put = (p, n, look, b, w) => { at.push(p.x, p.y, p.z); out.push(n.x, n.y, n.z); part.push(...look); bones.push(...b); weights.push(...w); };
  for (const name of ['lower', 'arms', 'upper', 'pack']) {
    const g = parts[`${name}-${level}`], { position: p, normal: n, kind, skinIndex: b, skinWeight: w } = g.attributes;
    add(g, (k) => { const id = kind ? kind.normalized ? Math.round(kind.getX(k) * 255) : kind.getX(k) : 0, stuff = STUFF[id] ?? STUFF[0], light = .2126 * stuff[1] + .7152 * stuff[2] + .0722 * stuff[3]; put(_v.fromBufferAttribute(p, k), _n.fromBufferAttribute(n, k), [clamp(light ** .55 * 1.35, 0, 1), SHINES.has(stuff[0]) ? 1 : 0], [b.getX(k), b.getY(k), b.getZ(k), b.getW(k)], [w.getX(k), w.getY(k), w.getZ(k), w.getW(k)]); });
  }
  // the gloves, shut about the bars once and for all
  [-1, 1].forEach((side, i) => {
    const g = parts.gloves[level][i], { position: p, normal: n, skinIndex: b, skinWeight: w } = g.attributes, joints = new GloveBones(side); joints.set(POSES.fist ?? POSES.grip ?? POSES.loose); const _p = new V(), _q = new V();
    add(g, (k) => { _p.set(0, 0, 0); _q.set(0, 0, 0); for (const c of ['getX', 'getY', 'getZ', 'getW']) { const m = joints.matrices[b[c](k)], much = w[c](k); if (!(much > 0) || !m) continue; _p.addScaledVector(_v.fromBufferAttribute(p, k).applyMatrix4(m), much); _q.addScaledVector(_n.fromBufferAttribute(n, k).transformDirection(m), much); } _p.z -= .022; put(_p, _q.normalize(), [.42, 0], [HANDS + i, 0, 0, 0], [1, 0, 0, 0]); });
  });
  // the bicycle: every piece told from the thing that carries it
  const nodes = NODES(bike), { rows } = bike.kit, shade = (y) => { const c = rows[Math.round((y ?? 0) * 255) * 3] ?? [.5, .5, .5]; return clamp((.2126 * c[0] + .7152 * c[1] + .0722 * c[2]) ** .5 * 1.25, .06, 1); };
  for (const mesh of bike.levels[detail].length ? bike.levels[detail] : bike.levels.hull) {
    let node = mesh.parent; const m = new THREE.Matrix4(); while (node && !nodes.includes(node)) { node.updateMatrix(); m.premultiply(node.matrix); node = node.parent; } const bone = HANDS + 2 + nodes.indexOf(node), { position: p, normal: n, _paint } = mesh.geometry.attributes;
    add(mesh.geometry, (k) => put(_v.fromBufferAttribute(p, k).applyMatrix4(m), _n.fromBufferAttribute(n, k).transformDirection(m), [shade(_paint?.getY(k)), 0], [bone, 0, 0, 0], [1, 0, 0, 0]));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', list(at, 3)); g.setAttribute('normal', list(out, 3)); g.setAttribute('aPart', list(part, 2)); g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(bones), 4)); g.setAttribute('skinWeight', list(weights, 4)); g.setIndex(at.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(index), 1) : new THREE.BufferAttribute(new Uint16Array(index), 1));
  g.boundingSphere = new THREE.Sphere(new V(0, .95, 0), 1.8); return g;
}

/**
 * How one of them stands and how the bicycle lies under them. After update(): `at` and `turn`, where the skeleton's own
 * root goes, in the axes the ride is told in (as they are: nothing like the board's ACROSS); then lays(), which needs the
 * rig as that pose has laid it, and fills `extra`, EXTRA bones.
 */
export class GhostRider {
  constructor() { if (!kit) throw new Error('bikeForms() first'); this.rider = new Rider(); this.bike = new Ibex(kit); this.nodes = NODES(this.bike); this.turnBack = new THREE.Quaternion(); this.pedals = [new THREE.Quaternion(), new THREE.Quaternion()]; }
  reset() { this.rider.reset(); }
  get at() { return this.rider.at; }
  get turn() { return this.rider.turn; }
  update(dt, ride, pose) {
    const { rider, bike } = this, { see } = ride; rider.saddled = true; rider.update(dt, ride, pose);
    this.turnBack.copy(rider.frame.turn).invert(); rider.pedals.forEach((q, i) => this.pedals[i].copy(this.turnBack).multiply(q));
    bike.pose({ front: see.front, rear: see.rear, fork: rider.fork, rollFront: see.rollFront, rollRear: see.rollRear, crank: see.crank, post: rider.post, pedals: this.pedals }); bike.blow(dt, ride.thrust, ride.trim); return pose;
  }
  lays(rig, extra) {
    for (let i = 0; i < 2; i++) { extra[i].matrix.compose(rig.at.wrist[i], rig.turn.hand[i], ONE); extra[i].matrixWorldNeedsUpdate = true; } const { rider, bike, nodes } = this;
    bike.root.position.copy(rider.frame.at); bike.root.quaternion.copy(rider.frame.turn); bike.root.updateMatrixWorld(true); nodes.forEach((node, k) => { extra[2 + k].matrix.copy(node.matrixWorld); extra[2 + k].matrixWorldNeedsUpdate = true; });
  }
  /** How hard it burns, 0..1. */
  get burn() { return Math.max(this.bike.engines[0].burn, this.bike.engines[1].burn); }
}

// One of those a race shows (Ghost of ../race/show.js, asked for the same things): somebody on a bicycle, made of light.
const LIGHTS = [[.00, .62, .46], [1.0, .06, .32], [.34, .12, 1.0], [1.0, .44, .01], [.18, .66, .03]], NEAR = 18, _a = new V(), _zero = new V(), { damp } = THREE.MathUtils;
export class BikeGhost {
  constructor(show, made) {
    this.show = show; this.forms = made; this.rig = new Rig(); this.pose = new Pose(); this.rider = new GhostRider(); this.root = new THREE.Group(); this.root.name = 'race-rival'; this.root.visible = false;
    this.extra = Array.from({ length: EXTRA }, () => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; return b; }); this.root.add(...this.rig.bones, ...this.extra); this.skeleton = new THREE.Skeleton([...this.rig.bones, ...this.extra], [...this.rig.skeleton.boneInverses, ...this.extra.map(() => new THREE.Matrix4())]);
    this.look = { tint: new THREE.Vector4(), state: new THREE.Vector4() };
    this.meshes = [show.ghostDepth, show.ghostLight].map((material, k) => {
      const mesh = new THREE.SkinnedMesh(made.near, material); mesh.name = material.name; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 32 + k * .1; mesh.castShadow = false; mesh.bind(this.skeleton, new THREE.Matrix4()); this.root.add(mesh);
      mesh.onBeforeRender = () => { const { uTint, uState, uSun } = material.uniforms; uTint.value.copy(this.look.tint); uState.value.copy(this.look.state); uSun.value.copy(show.sun); }; return mesh;
    });
    show.root.add(this.root);
  }
  takes(dummy, k) { this.dummy = dummy; this.rider.reset(); this.shown = 0; this.gone = 0; this.lift = undefined; this.light = LIGHTS[k % LIGHTS.length]; dummy.light = this.light; }
  update(dt, eye, day) {
    const { dummy, rig, pose, root, show, rider } = this, { ride } = dummy, { chart } = show.course, { see } = ride; rider.update(Math.max(dt, 1e-4), ride, pose);
    // as high over the ground that is drawn as over their own
    const drawn = show.drawnAt(see.at.x, see.at.z), off = drawn === null ? 0 : clamp(drawn - chart.snow(see.at.x, see.at.z), -3, 3); this.lift = this.lift === undefined ? off : damp(this.lift, off, 5, dt);
    _a.copy(rider.at); _a.y += this.lift; show.place(root, _a, rider.turn); rig.lay(pose, _zero, 0); rider.lays(rig, this.extra); root.updateMatrixWorld(true); this.skeleton.update();
    const far = root.position.distanceTo(eye), form = far < NEAR ? this.forms.near : this.forms.far; if (this.meshes[0].geometry !== form) for (const m of this.meshes) m.geometry = form; this.far = far;
    this.look.tint.set(...this.light, day.gain); this.look.state.set(this.shown, rider.burn, this.gone, show.time % 1000); root.visible = this.shown > 0 && this.gone < 1; for (const m of this.meshes) m.layers.set(show.layer);
  }
}
