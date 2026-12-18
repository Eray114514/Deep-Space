import * as THREE from 'three';
import { buildHand } from '../weapons/viewmodel-kit.js';

const V = THREE.Vector3;
const up = new V(0, 1, 0);
const { smoothstep, lerp } = THREE.MathUtils;

function glove(side, closed) {
  return buildHand({
    mirror: side < 0, gloveOnly: true, forearm: [0, 0, 1],
    fingers: closed
      ? [[.66, 1.36, .76, .03], [.82, 1.51, .88, 0], [.89, 1.49, .9, -.03], [.95, 1.42, .94, -.05]]
      : [[.08, .14, .08, .06], [.12, .17, .11, 0], [.15, .22, .15, -.04], [.2, .26, .17, -.11]],
    thumb: closed
      ? [[-.54, -.42, -.74], [.25, -.53, -.85], [.83, -.23, -.46]]
      : [[-.76, -.22, -.63], [-.3, -.35, -.88], [.04, -.41, -.91]],
  }).fabric;
}

// The foreground object owns its animation, materials and buffers. Sample its
// local transforms in the shoulder frame for the external view. Only the glove
// up to the pressure seal is drawn here, since the skeleton supplies the arms.
class HeldModel {
  constructor(source) {
    this.source = source;
    this.root = new THREE.Group();
    this.parts = [];
    this.wrists = [];
    this.crops = [];
    const visit = (node, parent) => {
      const count = node.geometry?.userData.gloveCount;
      let geometry = node.geometry;
      if (count) {
        geometry = new THREE.BufferGeometry();
        for (const [key, buffer] of Object.entries(node.geometry.attributes)) geometry.setAttribute(key, buffer);
        geometry.setIndex(node.geometry.index);
        geometry.setDrawRange(0, count);
        this.crops.push(geometry);
      }
      const copy = node.isMesh ? new THREE.Mesh(geometry, node.material) : new THREE.Group();
      copy.frustumCulled = false;
      copy.matrixAutoUpdate = false;
      parent.add(copy);
      this.parts.push([node, copy]);
      if (node.name === 'fp-left-hand') this.wrists[0] = copy;
      if (node.name === 'fp-right-hand') this.wrists[1] = copy;
      for (const child of node.children) visit(child, copy);
    };
    visit(source, this.root);
  }

  sync(chest, frame, pitch) {
    this.root.quaternion.copy(frame).multiply(rotation.setFromAxisAngle(xAxis, pitch * .78));
    this.root.position.set(.015, .18, -.03).applyQuaternion(frame).add(chest);
    for (const [node, copy] of this.parts) {
      if (node.matrixAutoUpdate) node.updateMatrix();
      copy.matrix.copy(node.matrix);
      copy.visible = node.visible;
      if (node.morphTargetInfluences) copy.morphTargetInfluences = node.morphTargetInfluences;
      copy.matrixWorldNeedsUpdate = true;
    }
    this.root.updateMatrixWorld(true);
  }
}

const xAxis = new V(1, 0, 0);
const rotation = new THREE.Quaternion();
const frame = new THREE.Quaternion();
const basis = new THREE.Matrix4();
const local = new THREE.Matrix4();
const downArm = new V(), across = new V(), back = new V();
const elbow = new V(), wrist = new V(), target = new V(), pole = new V(), goal = new V();
const upper = new V(), forearm = new V();
const seatRotation = new THREE.Quaternion();
const grip = new THREE.Quaternion();
const euler = new THREE.Euler();

export class ExplorerArms {
  constructor(root, material) {
    this.root = root;
    this.models = new Map();
    this.gloves = [-1, 1].map(side => {
      const open = glove(side, false), closed = glove(side, true);
      open.morphAttributes.position = [closed.attributes.position];
      open.morphAttributes.normal = [closed.attributes.normal];
      // The close-up material multiplies fabric colours by the dark base
      // weave. Bake that tint for the body shader and share its cabin fill.
      const { color, position, uv } = open.attributes;
      const aux = new THREE.BufferAttribute(new Float32Array(position.count * 4), 4);
      const aux2 = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
      for (let k = 0; k < position.count; k++) {
        const trim = color.getX(k) >= 17;
        const leather = position.getZ(k) < .008 && !trim;
        color.setXYZ(k, .011 * color.getX(k), .013 * color.getY(k), .015 * color.getZ(k));
        aux.setXYZW(k, 0, trim ? .45 : leather ? .59 : .83, .025, 1);
        aux2.setXYZ(k, trim ? .1 : 1.12, trim ? 0 : -1, leather ? 1 : 0);
        const y = position.getY(k);
        uv.setXY(k, 4.2 * (position.getX(k) + y * .63), 4.2 * (position.getZ(k) - y * .8));
      }
      open.setAttribute('aux', aux);
      open.setAttribute('aux2', aux2);
      const hand = new THREE.Mesh(open, material);
      hand.name = side < 0 ? 'explorer-glove-left' : 'explorer-glove-right';
      hand.receiveShadow = true;
      root.add(hand);
      return hand;
    });
  }

  solve(body, shoulders, fwd, right, chest, ik, write, joints) {
    const { external, wSeat, wAir, wSprint, wMove, wSlide, wCrouch, phase, time, motion } = body;
    const { seat, held, dive, pitch, swim } = motion;
    const wSwim = swim && !dive ? body.wSwim || 0 : 0;
    const origin = body._localPos;
    const action = motion.reach;
    const extend = action ? smoothstep(action.age, 0, .24) * (1 - smoothstep(action.age, .30, .58)) : 0;
    const left = Number.isFinite(action?.x) &&
      (action.x - origin.x) * right.x + (action.z - origin.z) * right.z < 0;
    frame.setFromRotationMatrix(basis.makeBasis(right, up, back.copy(fwd).negate()));
    if (this.current) this.current.root.visible = false;
    this.current = null;
    if (held && external) {
      if (!this.models.has(held)) {
        const model = new HeldModel(held);
        model.root.traverse(node => { node.layers.mask = body.mesh.layers.mask; });
        this.models.set(held, model);
        this.root.add(model.root);
      }
      this.current = this.models.get(held);
      this.current.root.visible = true;
      this.current.sync(goal.subVectors(chest, origin), frame, pitch);
      this.root.updateMatrixWorld(true);
      local.copy(this.root.matrixWorld).invert();
    }
    const walking = wMove * (1 - wAir) * (1 - wSlide);
    const run = walking * wSprint * (1 - wSeat);
    // Phase zero is left foot contact. The opposite arm drives forward
    // with the rising knee, then starts coming back before touchdown.
    const cycle = (phase + .12) * 2 * Math.PI;
    // Ease through a strafe instead of flipping the arms when backing up.
    const direction = 2 * smoothstep(body.vel.dot(fwd), -2.4, 2.4) - 1;
    for (let i = 0; i < 2; i++) {
      const sign = i ? 1 : -1;
      const hand = this.gloves[i], shoulder = shoulders[i];
      const release = i === 0 ? motion.release : 0;
      const press = i === (left ? 0 : 1) && !held ? extend : 0;
      hand.visible = body.arms.visible && (!held || release > 0);
      hand.castShadow = body.mesh.castShadow;
      const swing = sign * Math.cos(phase * 2 * Math.PI) * walking;
      const reach = .095 + swing * .18
        + .08 * wCrouch + .14 * wSlide + wAir * (.14 - .12 * sign);
      const drop = .53 - .08 * wCrouch - .13 * wSlide - .26 * wAir
        - .08 * swing * swing - .036 * swing + .004 * Math.sin(time * 1.8);
      const spread = .081 + .04 * wCrouch + .165 * wAir + .083 * wSlide;
      target.copy(shoulder).addScaledVector(right, sign * spread).addScaledVector(fwd, reach);
      target.y -= drop;
      pole.copy(fwd).negate().addScaledVector(right, sign * .49).addScaledVector(up, -.42);
      let curl = .34 + .41 * wSprint;
      const socket = this.current?.wrists[i];
      if (run > 0 && !socket && !dive) {
        const drive = sign * direction * Math.cos(cycle);
        const shoulderAngle = -.32 + .73 * drive;
        const elbowBend = 1.59 + .26 * drive + .11 * sign * direction * Math.sin(cycle);
        const lowerAngle = shoulderAngle + elbowBend;
        // Keep the elbows beside the vest and let the fists track inward
        // on the upswing. Feed the two segment directions to the same IK
        // as walking so reaching and transitions retain their full range.
        upper.copy(fwd).multiplyScalar(Math.sin(shoulderAngle))
          .addScaledVector(up, -Math.cos(shoulderAngle)).addScaledVector(right, sign * .18).normalize();
        forearm.copy(fwd).multiplyScalar(Math.sin(lowerAngle))
          .addScaledVector(up, -Math.cos(lowerAngle)).addScaledVector(right, -sign * (.21 + .21 * drive)).normalize();
        goal.copy(shoulder).addScaledVector(upper, .30).addScaledVector(forearm, .278);
        target.lerp(goal, run);
        pole.lerp(goal.subVectors(upper, forearm).normalize(), run);
      }
      if (socket) {
        goal.set(0, 0, .023).applyMatrix4(socket.matrixWorld).applyMatrix4(local);
        target.copy(goal).add(origin);
        pole.copy(up).negate().addScaledVector(right, sign * .52).addScaledVector(fwd, -.35);
        if (release > 0) socket.visible = false;
      }
      if (press > 0) {
        goal.copy(shoulder).addScaledVector(fwd, .51).addScaledVector(up, -.09);
        if (Number.isFinite(action.x)) {
          goal.x = action.x;
          goal.z = action.z;
        }
        target.lerp(goal, press);
        curl = lerp(curl, .04, press);
      }
      if (release > 0) {
        // The game reports the instant the object leaves the hand. Follow
        // through and recover to the live support socket or the idle pose.
        const weight = smoothstep(release, 0, .7);
        goal.copy(shoulder).addScaledVector(fwd, .52).addScaledVector(up, .18 * release);
        target.lerp(goal, weight);
        curl = lerp(held ? .95 : curl, .03, weight);
      }
      if (seat && wSeat > 0) {
        // See command_seat.py. STICK and the keypad ride the rotating bucket.
        // Lift the wrist over the grip before the elbow returns to the side.
        const release = smoothstep(seat.slide, .06, .85);
        seatRotation.setFromAxisAngle(up, seat.yaw);
        goal.set(sign * (i ? .365 : .333), i ? .827 : .773, i ? -.118 : -.11);
        if (i && seat.stick) {
          goal.set(.03, .092, .082).applyQuaternion(seat.stick).add(stickPivot);
        }
        goal.x -= sign * .107 * release;
        goal.y += .105 * Math.sin(Math.PI * release) - (i ? .074 : .02) * release;
        goal.z -= .145 * release;
        goal.applyQuaternion(seatRotation).add(goalPivot.fromArray(seat.pivot));
        target.lerp(goal, wSeat);
        pole.lerp(back.set(.45 * sign, -.6, 1).applyQuaternion(seatRotation), wSeat);
        curl = lerp(curl, i ? .95 - .8 * release : .06, wSeat);
      }
      if (dive) {
        const handle = dive.hands[i];
        target.set(0, 0, .022).applyQuaternion(handle.quaternion).add(handle.position);
        pole.set(sign, -.28, .42);
        curl = handle.morphTargetInfluences[0];
      }
      // Swimming: cupped hands, the palm turned to the water it is moving.
      let palmOut = 0, palmBack = 0;
      if (wSwim > 0 && !socket) {
        const move = Math.min(1, Math.max(0, swim.move || 0));
        const sprint = Math.min(1, Math.max(0, swim.sprint || 0));
        const phase = (((swim.phase || 0) % 1) + 1) % 1;
        const tread = 1 - move, breast = move * (1 - sprint), crawl = move * sprint;
        const scull = phase * 4 * Math.PI + i * .6;
        let ahead = (.27 + .04 * Math.cos(scull)) * tread;
        let out = (.20 + .15 * Math.sin(scull)) * tread;
        let rise = (-.24 + .02 * Math.cos(scull * .5)) * tread;
        const b = alongPath(BREAST_PATH, phase);
        ahead += b[0] * breast; out += b[1] * breast; rise += b[2] * breast;
        const armPhase = (phase + (i ? .5 : 0)) % 1;
        const cr = alongPath(CRAWL_PATH, armPhase);
        ahead += cr[0] * crawl; out += cr[1] * crawl; rise += cr[2] * crawl;
        // Seen from the swimmer's own eyes the strokes ride a little higher
        // and further out, so the reach and the catch show above the water.
        if (!external) { ahead += .10 * move; rise += .13 * move; }
        const pull = smoothstep(phase, .22, .36) * (1 - smoothstep(phase, .48, .62));
        const recovery = smoothstep(armPhase, .5, .62) * (1 - smoothstep(armPhase, .88, 1));
        palmOut = (.9 * pull * breast + .5 * Math.sin(scull) * tread) * wSwim;
        palmBack = smoothstep(armPhase, .08, .24) * (1 - smoothstep(armPhase, .44, .56)) * crawl * wSwim;
        swimGoal.copy(shoulder).addScaledVector(fwd, ahead)
          .addScaledVector(right, sign * out).addScaledVector(up, rise);
        swimPole.copy(right).multiplyScalar(sign * .9)
          .addScaledVector(up, .2 + .8 * recovery * crawl).addScaledVector(fwd, -.3);
        target.lerp(swimGoal, wSwim);
        pole.lerp(swimPole, wSwim);
        curl = lerp(curl, .1, wSwim);
      }
      ik(shoulder, target, .30, .278, pole, elbow, wrist, .996, .20);
      write(i ? joints.rElbow : joints.lElbow, elbow);
      write(i ? joints.rHand : joints.lHand, wrist);
      downArm.subVectors(elbow, wrist).normalize();
      across.copy(right).multiplyScalar(sign).projectOnPlane(downArm);
      if (across.lengthSq() < 1e-5) across.copy(up).projectOnPlane(downArm);
      across.normalize();
      if (wSwim > 0 && !socket) {
        // The palm faces away from `across`: down to glide, out on the
        // breaststroke pull, back along the body through the crawl pull.
        palm.copy(up).addScaledVector(right, -sign * palmOut).addScaledVector(fwd, palmBack * 1.6)
          .projectOnPlane(downArm);
        if (palm.lengthSq() > 1e-5) across.lerp(palm.normalize(), wSwim).normalize();
      }
      back.crossVectors(across, downArm);
      grip.setFromRotationMatrix(basis.makeBasis(back, across, downArm));
      if (press > 0 || release > 0) {
        rotation.setFromEuler(euler.set(-.19, 0, sign * -.36, 'YXZ')).premultiply(frame);
        grip.slerp(rotation, Math.max(press, smoothstep(release, 0, .44)));
      }
      if (seat && wSeat > 0) {
        const release = smoothstep(seat.slide, 0, .85);
        rotation.setFromEuler(euler.set(-.12, 0, i ? -1.57 + release * 1.27 : .20, 'YXZ'));
        grip.slerp(rotation.premultiply(seatRotation), wSeat);
      }
      if (dive) grip.copy(dive.hands[i].quaternion);
      hand.quaternion.copy(grip);
      hand.position.set(0, 0, -.022).applyQuaternion(grip).add(wrist).sub(origin);
      hand.morphTargetInfluences[0] = curl;
    }
  }

  dispose() {
    for (const obj of this.gloves) obj.geometry.dispose();
    for (const model of this.models.values()) for (const crop of model.crops) crop.dispose();
    this.models.clear();
  }
}

const goalPivot = new V();
const stickPivot = new V(.335, .735, -.2);

// Hand paths of the strokes, per arm, from its shoulder: [phase, ahead, out,
// up] in metres, `out` away from the body's midline. See _solveSwim for the
// clock they share with the legs.
const BREAST_PATH = [
  [0, .54, -.13, -.03], [.22, .54, -.13, -.03], [.50, .20, .36, -.20],
  [.66, .14, -.10, -.22], [.92, .54, -.13, -.03], [1, .54, -.13, -.03],
];
const CRAWL_PATH = [
  [0, .52, .02, -.02], [.09, .56, 0, -.05], [.27, .10, -.04, -.40], [.50, -.42, .10, -.20],
  [.75, -.05, .22, .16], [1, .52, .02, -.02],
];
const pathPoint = [0, 0, 0];
function alongPath(path, phase) {
  let k = 1;
  while (k < path.length - 1 && path[k][0] < phase) k++;
  const a = path[k - 1], b = path[k];
  const t = smoothstep((phase - a[0]) / Math.max(1e-6, b[0] - a[0]), 0, 1);
  for (let j = 0; j < 3; j++) pathPoint[j] = lerp(a[j + 1], b[j + 1], t);
  return pathPoint;
}
const swimGoal = new V(), swimPole = new V(), palm = new V();
