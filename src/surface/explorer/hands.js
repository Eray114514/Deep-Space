import * as THREE from 'three';
import { handTurn } from './posture.js';

// The two gloves, and what they are on: a tool, a switch, the ship's stick,
// the parachute's handles. What a hand has hold of has the say over the arm.

const V = THREE.Vector3, Q = THREE.Quaternion;
const { lerp, smoothstep } = THREE.MathUtils;
const X = new V(1, 0, 0), Y = new V(0, 1, 0);
const WRIST = .022;             // from the wrist to where the glove is modelled from

// The first-person tool owns its animation, materials and buffers. Sample its
// local transforms in the shoulders' frame for the view from outside. Only the
// glove up to the pressure seal is drawn: the skeleton has the arms.
class HeldModel {
  constructor(source) {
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
      copy.castShadow = copy.receiveShadow = !!node.isMesh && !node.material.transparent;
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

  sync(position, frame, pitch) {
    this.root.quaternion.copy(frame).multiply(_q.setFromAxisAngle(X, pitch * .78));
    this.root.position.copy(position);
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

/** Which hand goes to a switch, and how far it has gone. */
export function reaching(reach, at, yaw) {
  const w = reach ? smoothstep(reach.age, 0, .24) * (1 - smoothstep(reach.age, .30, .58)) : 0;
  const left = w > 0 && Number.isFinite(reach.x) && (reach.x - at.x) * Math.cos(yaw) - (reach.z - at.z) * Math.sin(yaw) < 0;
  return { w, i: left ? 0 : 1 };
}

export class Hands {
  constructor(root, material) {
    this.root = root;
    this.models = new Map();
    this.gloves = [-1, 1].map((side) => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      mesh.name = side < 0 ? 'explorer-glove-left' : 'explorer-glove-right';
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.visible = false;
      root.add(mesh);
      return mesh;
    });
    // in the root's space: { w, p: wrist, q: hand, pole }
    this.grips = [0, 1].map(() => ({ w: 0, p: new V(), q: new Q(), pole: new V() }));
  }

  dress(gloves) {
    this.gloves.forEach((mesh, i) => {
      mesh.geometry = gloves[i];
      mesh.updateMorphTargets();
    });
    // the tip of the pointing finger, from the wrist, and the way it points
    const p = gloves[1].morphAttributes.position[1], tip = new V(0, 0, 1), last = new V();
    for (let i = 0; i < p.count; i++) if (p.getZ(i) < tip.z) tip.fromBufferAttribute(p, i);
    let n = 0;
    for (let i = 0; i < p.count; i++) if (_p.fromBufferAttribute(p, i).z < tip.z + .032 && _p.z > tip.z + .018 && Math.hypot(_p.x - tip.x, _p.y - tip.y) < .022) { last.add(_p); n++; }
    this.finger = { tip: tip.clone().setZ(tip.z - WRIST), along: tip.sub(last.divideScalar(Math.max(1, n))).normalize() };
    this.dressed = true;
  }

  /** Before the bones are laid: where each hand has to be. */
  hold(body, pose, origin, yaw) {
    const { motion, external, wSeat } = body, { held, dive, loose, seat, pitch, reach, release } = motion;
    const base = _base.setFromAxisAngle(Y, yaw), at = body._localPos;
    for (const g of this.grips) g.w = 0;
    if (this.current) this.current.root.visible = false;
    this.current = null;
    this.release = 0;
    // From within the tool is drawn by its own pass, and this one is its shadow.
    if (held && body.loaded && (external || !body.framed)) {
      if (!this.models.has(held)) {
        const model = new HeldModel(held);
        this.models.set(held, model);
        this.root.add(model.root);
      }
      this.current = this.models.get(held);
      const { mask } = body.arms.layers;
      if (this.current.mask !== mask) {
        this.current.mask = mask;
        this.current.root.traverse((node) => { node.layers.mask = mask; });
      }
      this.current.root.visible = true;
      _p.set(.015, 1.47 - 1.005, -.05).applyQuaternion(_q.copy(pose.pelvisQ).multiply(pose.waistQ)).add(pose.pelvis).applyQuaternion(base).add(origin);
      this.current.sync(_p, base, pitch);
      this.root.updateMatrixWorld(true);
      _inverse.copy(this.root.matrixWorld).invert();
      for (let i = 0; i < 2; i++) {
        const socket = this.current.wrists[i], g = this.grips[i];
        if (!socket) continue;
        g.w = 1;
        _m.multiplyMatrices(_inverse, socket.matrixWorld);
        g.p.set(0, 0, WRIST).applyMatrix4(_m);
        g.q.setFromRotationMatrix(_m);
        g.pole.set((i ? 1 : -1) * .52, -1, .35).applyQuaternion(base);
      }
    }
    const { w: press, i } = reaching(reach, at, yaw);
    if (press > 0 && !held) {
      const known = Number.isFinite(reach.x), g = this.grips[i];
      g.p.set((i ? 1 : -1) * .19, 1.42, -.51).applyQuaternion(base).add(origin);
      if (known) { g.p.x = reach.x - at.x; g.p.z = reach.z - at.z; }
      handTurn(g.q, _a.set(0, .15, -1).applyQuaternion(base), _b.set((i ? 1 : -1) * .35, 1, 0).applyQuaternion(base));
      g.pole.set((i ? 1 : -1) * .5, -1, .3).applyQuaternion(base);
      g.w = press;
      pose.curl[i] = lerp(pose.curl[i], .04, press);
    }
    if (release > 0) {
      // Follow through from the instant the thing leaves the hand.
      const w = smoothstep(release, 0, .7), g = this.grips[0];
      _p.set(-.19, 1.485 + .18 * release, -.52).applyQuaternion(base).add(origin);
      handTurn(_q, _a.set(.1, .1, -1).applyQuaternion(base), _b.set(-.4, 1, 0).applyQuaternion(base));
      if (g.w > 0) { g.p.lerp(_p, w); g.q.slerp(_q, w); } else { g.p.copy(_p); g.q.copy(_q); g.w = w; g.pole.set(-.5, -1, .3).applyQuaternion(base); }
      pose.curl[0] = lerp(.6, .03, w);
      this.release = release;
    }
    if (seat && wSeat > 0) {
      // See command_seat.py. The stick and the keypad ride the rotating chair:
      // lift the wrist over the grip before the elbow comes back to the side.
      const off = smoothstep(seat.slide || 0, .06, .85), turn = _seat.setFromAxisAngle(Y, seat.yaw || 0);
      for (let i = 0; i < 2; i++) {
        const s = i ? 1 : -1, g = this.grips[i]; let grasp = 0;
        _p.set(s * (i ? .365 : .333), i ? .827 : .773, i ? -.118 : -.11);
        if (i && seat.stick) _p.set(.03, .092, .082).applyQuaternion(seat.stick).add(STICK);
        _p.x -= s * .107 * off;
        _p.y += .105 * Math.sin(Math.PI * off) - (i ? .074 : .02) * off;
        _p.z -= .145 * off;
        _p.applyQuaternion(turn).add(_a.fromArray(seat.pivot)).sub(at);
        _q.setFromEuler(_euler.set(-.12, 0, i ? -1.57 + smoothstep(seat.slide || 0, 0, .85) * 1.27 : .20, 'YXZ')).premultiply(turn);
        const throttle = !i && seat.throttle;
        const reach = throttle ? 1 - smoothstep(seat.slide || 0, 0, .30) : 0;
        if (reach > 0) {
          // The lever pivots on the console, not on the seat. The palm
          // covers the rubber crossbar and lifts clear before withdrawing.
          _b.set(.026, .185, -.058).applyQuaternion(throttle.quaternion).add(throttle.position).sub(at);
          _r.setFromEuler(_euler.set(-.17, .81, .10, 'YXZ'));
          _b.add(_a.set(0, .055, .117).applyQuaternion(_r));
          _p.lerp(_b, reach);
          _p.y += .10 * Math.sin(Math.PI * reach);
          _q.slerp(_r, reach);
        }
        if (seat.grips) {
          // both hands on a yoke, and round with it
          const { p, q, hold = 1 } = seat.grips[i], go = smoothstep(hold, 0, .80);
          _p.copy(p).sub(at);
          _q.copy(q);
          if (hold < 1) {
            // up from the thigh, over the rim from behind and above, and only then closed on it
            _r.copy(_q); _a.set(0, .045, .075).applyQuaternion(_r).multiplyScalar(1 - smoothstep(hold, .55, .86)); _p.add(_a);
            _b.set(.150 * s, .765, -.285); _p.lerp(_b, 1 - go); _p.y += .055 * Math.sin(Math.PI * go);
            handTurn(_r, _a.set(-.10 * s, -.16, -1), _b.set(.12 * s, 1, -.1)); _q.slerp(_r, 1 - smoothstep(hold, .08, .72));
          }
          grasp = lerp(.10, seat.curl, smoothstep(hold, .72, 1));
        }
        if (g.w > 0) { g.p.lerp(_p, wSeat); g.q.slerp(_q, wSeat); g.w = Math.max(g.w, wSeat); } else { g.p.copy(_p); g.q.copy(_q); g.w = wSeat; }
        g.pole.set(.45 * s, seat.grips ? -1.1 : -.6, seat.grips ? .35 : 1).applyQuaternion(turn);
        pose.curl[i] = lerp(pose.curl[i], seat.grips ? grasp : i ? .95 - .8 * off : .06 + .56 * reach, wSeat);
      }
    }
    if (dive) {
      for (let i = 0; i < 2; i++) {
        const from = dive.grips[i], g = this.grips[i];
        g.w = 1;
        g.p.copy(from.p).sub(at);
        g.q.copy(from.q);
        g.pole.copy(from.pole);
        pose.curl[i] = from.curl;
      }
    } else if (loose?.w > 0 && !held) {
      // Before a jump and after it: on the way to where the harness has them, or from there.
      for (let i = 0; i < 2; i++) {
        const from = loose.grips[i], g = this.grips[i];
        if (g.w > 0) continue;
        g.w = loose.w;
        g.p.copy(from.p).applyQuaternion(base); g.p.y += loose.eye;
        g.q.copy(base).multiply(from.q);
        g.pole.copy(from.pole).applyQuaternion(base);
        pose.curl[i] = lerp(pose.curl[i], from.curl, g.w);
      }
    }
  }

  /** After: the gloves go on the wrists. */
  follow(body) {
    const { rig, pose, arms } = body;
    for (let i = 0; i < 2; i++) {
      const mesh = this.gloves[i], socket = this.current?.wrists[i];
      const free = i === 0 && this.release > 0;
      mesh.visible = !!this.dressed && arms.visible && (!this.current || free);
      mesh.layers.mask = arms.layers.mask;
      if (free && socket) socket.visible = false;
      mesh.castShadow = body.castShadow;
      mesh.quaternion.copy(rig.turn.hand[i]);
      mesh.position.set(0, 0, -WRIST).applyQuaternion(mesh.quaternion).add(rig.at.wrist[i]);
      const point = i ? smoothstep(body.wrist.point.x, .15, .8) : 0;
      if (mesh.morphTargetInfluences) { mesh.morphTargetInfluences[0] = pose.curl[i] * (1 - point); mesh.morphTargetInfluences[1] = point; }
    }
  }

  dispose() {
    for (const mesh of this.gloves) mesh.geometry.dispose();
    for (const model of this.models.values()) for (const crop of model.crops) crop.dispose();
    this.models.clear();
  }
}

const STICK = new V(.335, .735, -.2);
const _a = new V(), _b = new V(), _p = new V(), _q = new Q(), _r = new Q(), _base = new Q(), _seat = new Q(), _m = new THREE.Matrix4(), _inverse = new THREE.Matrix4(), _euler = new THREE.Euler();
