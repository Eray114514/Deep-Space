// IBEX put together: which piece goes where, how the rear arm folds up its shock, and which
// way the engines blow. Pieces come from assets/ibex/ibex.glb (tools/blender/ibex); each is
// drawn once, and the other side gets its reflection. They wear the car's own surface.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Machine } from '../../rover/model.js';
import { finishTable } from '../../rover/finishes.js';
import { releaseTable } from '../../binary-asset.js';
import { AXIS, BB, CRANK, FRONT, HORN, JETS, MOUNT, PEDAL, PIVOT, POST_WAY, REAR, SADDLE, SHUT, STAND, STEER_AT, armTurn, pedalAt } from './shape.js';
import { legTurn } from './steps.js';

const V = THREE.Vector3, Q = THREE.Quaternion, X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1), AXLE = new V(...AXIS), { clamp, lerp } = THREE.MathUtils, { atan2, sin, cos, PI, hypot, min, max, abs } = Math;
const place = (to, from = [0, 0, 0]) => new V(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
const LEVER = [.232, 1.070, -.493], ENDS = [.0384, .0234], REST = hypot(HORN[1] - MOUNT[1], HORN[2] - MOUNT[2]) - ENDS[0] - ENDS[1];
const NEAR = 16, FAR = 60;
/** What of the car's palette it wears in a colour of its own: paler, to be seen among rocks. */
const PAINT = { shell: ['c9c4b6', .34], ochre: ['d07a1e', .34], graphite: ['3b3f43', .44], fibre: ['23272a', .30] };
const linear = (hex) => [0, 2, 4].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
const _a = new V(), _b = new V(), _q = new Q();

let loading;
export function loadIbex(options) {
  loading ||= releaseTable('/assets/ibex/ibex.glb', options).then((data) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '/assets/ibex/')).then(({ scene }) => {
    const pieces = new Map(), { places, finishes } = scene.userData; scene.traverse((o) => { if (!o.isMesh) return; pieces.set(o.userData.name || o.name, o.geometry); o.material.dispose(); });
    const rows = finishTable(finishes); finishes.forEach((name, i) => { const own = PAINT[name]; if (own) { linear(own[0]).forEach((v, k) => { rows[3 * i][k] = v; }); rows[3 * i + 1][0] = own[1]; } });
    return { pieces, places, finishes, rows, flipped: new Map() };
  }).catch((error) => { loading = null; throw error; });
  return loading;
}

export class Ibex extends Machine {
  constructor(kit) {
    super(kit); this.root.name = 'ibex'; const at = (node, to, from) => { node.position.copy(place(to, from)); return node; }, { wheel } = this.materials;
    this.part('frame', { whole: true });
    this.arm = at(this.part('arm', { whole: true }), PIVOT); this.fork = at(this.part('fork', { whole: true }), STEER_AT); this.lower = this.part('lower', { parent: this.fork, whole: true }); this.leg = place(FRONT, STEER_AT);
    this.wheels = [this.part('wheel', { parent: this.lower, material: wheel, whole: true }), at(this.part('wheel', { parent: this.arm, material: wheel, whole: true }), REAR, PIVOT)]; this.part('gear', { parent: this.wheels[1], material: wheel });
    this.seat = this.part('seat', { whole: true });
    this.shock = at(this.part('shock', { whole: true }), MOUNT); this.rod = this.part('shock rod', { whole: true }); this.coil = this.part('coil', { whole: true });
    this.cranks = [0, 1].map((i) => at(this.part('crank', { flip: !i, whole: true }), BB)); this.steps = [0, 1].map((i) => this.part('pedal', { flip: !i, whole: true }));
    this.levers = [0, 1].map((i) => at(this.part('lever', { flip: !i, parent: this.fork }), [i ? LEVER[0] : -LEVER[0], LEVER[1], LEVER[2]], STEER_AT));
    // each engine: `jet` is the middle of its mouth, and blows along its own +z
    this.engines = [-1, 1].map((s) => { const node = at(this.part('engine', { flip: s < 0, whole: true }), [s * JETS.rear[0], JETS.rear[1], JETS.rear[2]]), jet = new THREE.Object3D(); jet.position.z = JETS.mouth; node.add(jet); return { node, jet, aim: .25, burn: 0 }; });
    this.noses = [-1, 1].flatMap((s) => [-1, 1].map((e) => { const jet = new THREE.Object3D(); jet.position.set(s * JETS.nose[0], JETS.nose[1] + e * JETS.blow, JETS.nose[2]); jet.quaternion.setFromUnitVectors(Z, _a.set(0, e, 0)); this.root.add(jet); return { jet, side: s, up: e, burn: 0 }; }));
    this.stand = at(this.part('stand', { whole: true }), STAND); this.stilt = at(this.part('stand leg', { whole: true }), STAND); this.foot = this.part('stand foot', { parent: this.stilt, whole: true });
    this.squeeze = [0, 0]; this.pose({ front: 0, rear: 0, fork: 0, rollFront: 0, rollRear: 0, crank: 0, post: 0 });
  }

  setDetail(distance) {
    const detail = distance < NEAR ? 'near' : distance < FAR ? 'mid' : 'far'; this.far = distance; if (detail === this.detail) return; this.detail = detail;
    for (const m of this.levels.near) m.visible = detail === 'near'; for (const m of this.levels.hull) m.visible = detail !== 'far' && (detail === 'near' || !m.name.endsWith('.fine')); for (const m of this.levels.far) m.visible = detail === 'far';
  }

  /** front, rear: how far each wheel is up; fork: the bars, from straight, to the right; roll*: how far a wheel has turned; pedals: how each lies, in the frame; stand: how far its leg is swung out (0..1), and how long it is. */
  pose({ front, rear, fork, rollFront, rollRear, crank, post, pedals = null, brakes = [0, 0], stand = null }) {
    legTurn(this.stilt.quaternion, stand?.swing ?? 0); this.foot.position.z = stand?.long ?? SHUT;
    const a = armTurn(rear); this.arm.quaternion.setFromAxisAngle(X, -a); this.fork.quaternion.setFromAxisAngle(AXLE, -fork); this.lower.position.copy(this.leg).addScaledVector(AXLE, front);
    this.wheels[0].quaternion.setFromAxisAngle(X, -rollFront); this.wheels[1].quaternion.setFromAxisAngle(X, a - rollRear);
    this.seat.position.set(...SADDLE).addScaledVector(_a.set(...POST_WAY), post / POST_WAY[1]);
    // the arm's horn goes ahead as its wheel goes up, and shuts the spring
    const horn = place(HORN, PIVOT).applyQuaternion(this.arm.quaternion).add(place(PIVOT)), way = _b.copy(horn).sub(this.shock.position), long = way.length(); _q.setFromUnitVectors(Z, way.divideScalar(long));
    this.shock.quaternion.copy(_q); this.rod.quaternion.copy(_q); this.rod.position.copy(horn); this.coil.quaternion.copy(_q); this.coil.position.copy(this.shock.position).addScaledVector(way, ENDS[0]); this.coil.scale.set(1, 1, (long - ENDS[0] - ENDS[1]) / REST);
    this.cranks.forEach((node, i) => node.quaternion.setFromAxisAngle(X, -crank - i * PI)); this.steps.forEach((node, i) => { pedalAt(i, crank, node.position); if (pedals) node.quaternion.copy(pedals[i]); });
    this.levers.forEach((node, i) => { this.squeeze[i] = brakes[i]; node.quaternion.setFromAxisAngle(Y, (i ? -1 : 1) * .24 * brakes[i]); });
  }

  /**
   * What the engines give: `thrust` in the frame's axes, m/s2, by which they shove the other way; `trim`: how they turn it
   * (x: nose up, y: to the left, z: to the left over). dt: they swing only so fast.
   */
  blow(dt, thrust, trim, still = 1) {
    this.engines.forEach((e, i) => {
      const s = i ? 1 : -1, y = -thrust.y - s * trim.z * 5, z = -thrust.z, much = hypot(y, z), to = much > .8 ? atan2(-y, z) : .25; let turn = to - e.aim; turn = atan2(sin(turn), cos(turn)); e.aim += clamp(turn, -17 * dt, 17 * dt); e.node.quaternion.setFromAxisAngle(X, e.aim);
      const on = clamp((much - .8) / 16, 0, 1.45) * max(.25, cos(turn)) * still; e.burn += (on - e.burn) * (1 - Math.exp(-(on > e.burn ? 24 : 11) * dt));
    });
    for (const n of this.noses) { const on = clamp((-n.up * trim.x * 1.1 - .12) * 1.2, 0, 1.1) * still; n.burn += (on - n.burn) * (1 - Math.exp(-(on > n.burn ? 30 : 13) * dt)); }
    const all = max(this.engines[0].burn, this.engines[1].burn), { uniforms: u } = this; u.uGlowA.value.set(.95, .72, .50).multiplyScalar(all * 1.1); u.uLampHigh.value.set(.6, 1, 2.6, all * 9);
  }
}
export { CRANK, PEDAL, lerp };
