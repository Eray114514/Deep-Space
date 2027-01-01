import * as THREE from 'three';
import { BODY_SHADE_LAYER } from '../../render-layers.js';
import { handTurn } from './posture.js';
import { GloveBones, POSES, blend, curled, pointing } from './glove.js';
import { ToolArm, shapeOf } from './tool-arm.js';

// The two gloves, and what they are on: a tool, a switch, the ship's stick,
// the parachute's handles. What a hand has hold of has the say over the arm.

const V = THREE.Vector3, Q = THREE.Quaternion;
const { lerp, smoothstep } = THREE.MathUtils;
const X = new V(1, 0, 0), Y = new V(0, 1, 0);
const WRIST = .022;             // from the wrist to where the glove is modelled from

// The first-person tool owns its animation, materials and buffers. Sample its
// local transforms in the shoulders' frame for the view from outside, where the
// hands that hold it are the body's own.
class HeldModel {
  constructor(source) {
    this.root = new THREE.Group();
    this.parts = [];
    this.hands = [];
    const visit = (node, parent) => {
      const copy = node.isMesh ? new THREE.Mesh(node.geometry, node.material) : new THREE.Group();
      copy.castShadow = copy.receiveShadow = !!node.isMesh && !node.material.transparent;
      copy.frustumCulled = false;
      copy.matrixAutoUpdate = false;
      parent.add(copy);
      this.parts.push([node, copy]);
      const { hand } = node.userData;
      if (hand) { this.hands[hand.side < 0 ? 0 : 1] = { copy, hand, shape: new Float32Array(28) }; return; }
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
  constructor(root, material, shaded) {
    this.root = root;
    this.material = material;
    this.models = new Map();
    this.arms = new Map();        // of the views that have arms of their own: a tool's, the parachute's
    this.bones = [-1, 1].map((side) => new GloveBones(side));
    const pair = (name) => this.bones.map((bones, i) => {
      const mesh = new THREE.SkinnedMesh(blank, material);
      mesh.name = `explorer-glove-${i ? 'right' : 'left'}${name}`;
      mesh.frustumCulled = false;
      mesh.visible = false;
      bones.bind(mesh);
      root.add(mesh);
      return mesh;
    });
    this.gloves = pair('');
    for (const mesh of this.gloves) mesh.receiveShadow = true;
    // as the suit has it: an outline casts the shadow, which no eye is shown
    this.shades = shaded ? pair('-shade') : null;
    this.shades?.forEach((mesh) => mesh.layers.set(BODY_SHADE_LAYER));
    // in the root's space: { w, p: wrist, q: hand, pole }, and what the fingers do there
    this.grips = [0, 1].map(() => ({ w: 0, p: new V(), q: new Q(), pole: new V(), shape: null, much: 0 }));
  }

  dress(parts, suit) {
    const { gloves } = parts;
    this.suit = { parts, suit, glove: this.material };
    this.gloves.forEach((mesh, i) => { mesh.geometry = gloves.near[i]; });
    this.shades?.forEach((mesh, i) => { mesh.geometry = gloves.shade[i]; });
    // the tip of the pointing finger, from the wrist, and the way it points
    const { tip, along } = pointing();
    this.finger = { tip: tip.setZ(tip.z - WRIST), along };
    this.dressed = true;
  }

  /**
   * What is held before the player's own eyes is drawn by itself, and the arms
   * with it: each node of `held` that says what a hand does there gets one.
   */
  sleeves(held) {
    let arms = this.arms.get(held);
    if (!arms) {
      arms = [];
      held.traverse((node) => { if (node.userData.hand) arms.push(node); });
      this.arms.set(held, arms = arms.map((node) => new ToolArm(node, this.suit)));
    }
    for (const arm of arms) arm.update();
  }

  /** Before the bones are laid: where each hand has to be. */
  hold(body, pose, origin, yaw) {
    const { motion, external, wSeat } = body, { held, dive, mount, loose, seat, pitch, reach, release } = motion;
    const base = _base.setFromAxisAngle(Y, yaw), at = body._localPos;
    for (const g of this.grips) { g.w = 0; g.much = 0; }
    if (this.current) this.current.root.visible = false;
    this.current = null;
    if (this.dressed && held && !external) this.sleeves(held);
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
        const on = this.current.hands[i], g = this.grips[i];
        if (!on) continue;
        g.w = g.much = 1;
        g.shape = shapeOf(on.shape, on.hand);
        _m.multiplyMatrices(_inverse, on.copy.matrixWorld);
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
      g.shape = POSES.point; g.much = press;
    }
    if (release > 0) {
      // Follow through from the instant the thing leaves the hand.
      const w = smoothstep(release, 0, .7), g = this.grips[0];
      _p.set(-.19, 1.485 + .18 * release, -.52).applyQuaternion(base).add(origin);
      handTurn(_q, _a.set(.1, .1, -1).applyQuaternion(base), _b.set(-.4, 1, 0).applyQuaternion(base));
      if (g.w > 0) { g.p.lerp(_p, w); g.q.slerp(_q, w); } else { g.p.copy(_p); g.q.copy(_q); g.w = w; g.pole.set(-.5, -1, .3).applyQuaternion(base); }
      pose.curl[0] = lerp(.6, .03, w);
      g.much *= 1 - w;
    }
    if (seat && wSeat > 0) {
      // See command_seat.py. The stick and the keypad ride the rotating chair:
      // lift the wrist over the grip before the elbow comes back to the side.
      const off = smoothstep(seat.slide || 0, .06, .85), turn = _seat.setFromAxisAngle(Y, seat.yaw || 0);
      // To get up both hands go to the arms of the chair, push, and let go of them on the way.
      const push = Number.isFinite(seat.rise) ? smoothstep(seat.turn || 0, .40, .92) : 0, go = smoothstep(seat.rise || 0, .54, .76);
      for (let i = 0; i < 2; i++) {
        const s = i ? 1 : -1, g = this.grips[i]; let grasp = 0;
        _p.set(s * (i ? .365 : .333), i ? .827 : .773, i ? -.118 : -.11);
        if (i && seat.stick) _p.set(.044, .0913, .0765).applyQuaternion(seat.stick).add(STICK);
        _p.x -= s * .107 * off;
        _p.y += .105 * Math.sin(Math.PI * off) - (i ? .074 : .02) * off;
        _p.z -= .145 * off;
        _p.applyQuaternion(turn).add(_a.fromArray(seat.pivot)).sub(at);
        _q.setFromEuler(_euler.set(-.12, 0, i ? -1.57 + smoothstep(seat.slide || 0, 0, .85) * 1.27 : .20, 'YXZ')).premultiply(turn);
        if (push > 0) {
          // (over the arm of it, and down on the pad)
          _b.set(s * REST_ON[0], REST_ON[1] + .09 * Math.sin(Math.PI * push), REST_ON[2] - .05 * smoothstep(seat.rise, .20, .56)).applyQuaternion(turn).add(_a.fromArray(seat.pivot)).sub(at);
          _p.lerp(_b, push);
          handTurn(_r, _a.set(s * .10, -.16, -1).applyQuaternion(turn), _b.set(s * .20, 1, -.12).applyQuaternion(turn)); _q.slerp(_r, push);
        }
        const throttle = !i && seat.throttle;
        const reach = throttle ? 1 - smoothstep(seat.slide || 0, 0, .30) : 0;
        if (reach > 0) {
          // The lever pivots on the console, not on the seat. The palm
          // covers the rubber crossbar and lifts clear before withdrawing.
          _b.set(.026, .185, -.058).applyQuaternion(throttle.quaternion).add(throttle.position).sub(at);
          _r.setFromEuler(_euler.set(-.17, .81, .10, 'YXZ'));
          _b.add(_a.set(0, .0436, .1207).applyQuaternion(_r));
          _p.lerp(_b, reach);
          _p.y += .10 * Math.sin(Math.PI * reach);
          _q.slerp(_r, reach);
        }
        if (seat.grips) {
          // both hands on a yoke, and round with it
          const { p, q, hold = 1 } = seat.grips[i], go = smoothstep(hold, 0, .80);
          _q.copy(q);
          _p.set(0, .0064, .0239).applyQuaternion(_q).add(p).sub(at);
          if (hold < 1) {
            // up from the thigh, over the rim from behind and above, and only then closed on it
            _r.copy(_q); _a.set(0, .045, .075).applyQuaternion(_r).multiplyScalar(1 - smoothstep(hold, .55, .86)); _p.add(_a);
            _b.set(.150 * s, .765, -.285); _p.lerp(_b, 1 - go); _p.y += .055 * Math.sin(Math.PI * go);
            handTurn(_r, _a.set(-.10 * s, -.16, -1), _b.set(.12 * s, 1, -.1)); _q.slerp(_r, 1 - smoothstep(hold, .08, .72));
          }
          grasp = lerp(.10, seat.curl, smoothstep(hold, .72, 1));
        }
        const held = wSeat * (1 - go);
        if (g.w > 0) { g.p.lerp(_p, held); g.q.slerp(_q, held); g.w = Math.max(g.w, held); } else { g.p.copy(_p); g.q.copy(_q); g.w = held; }
        g.pole.set(.45 * s, seat.grips ? -1.1 : -.6, seat.grips ? .35 : 1).applyQuaternion(turn);
        pose.curl[i] = lerp(pose.curl[i], i || seat.grips ? .4 : .3, wSeat);
        g.shape = seat.grips ? POSES.wheel : i ? POSES.stick : POSES.bar;
        g.much = wSeat * (seat.grips ? smoothstep(grasp, 0, .7) : i ? 1 - off : reach);
      }
    }
    if (mount) {
      // (the pose brings the hand there; this shuts it, on the edge of a board or on a line overhead)
      for (let i = 0; i < 2; i++) {
        const g = this.grips[i], line = mount.line?.[i] ?? 0;
        g.shape = mount.shapes?.[i] ?? (line > mount.grip[i] ? POSES.line : POSES.edge); g.much = Math.max(line, mount.grip[i]);
      }
      return;
    }
    if (dive) {
      for (let i = 0; i < 2; i++) {
        const from = dive.grips[i], g = this.grips[i];
        g.w = 1;
        g.p.copy(from.p).sub(at);
        g.q.copy(from.q);
        g.pole.copy(from.pole);
        g.shape = POSES.handle; g.much = from.curl;
        pose.curl[i] = .1;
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
        g.shape = POSES.handle; g.much = g.w * from.curl;
        pose.curl[i] = lerp(pose.curl[i], .1, g.w);
      }
    }
  }

  /** After: the gloves go on the wrists. */
  follow(body) {
    const { rig, pose, arms } = body;
    for (let i = 0; i < 2; i++) {
      const mesh = this.gloves[i];
      mesh.visible = !!this.dressed && arms.visible;
      mesh.layers.mask = arms.layers.mask;
      mesh.quaternion.copy(rig.turn.hand[i]);
      mesh.position.set(0, 0, -WRIST).applyQuaternion(mesh.quaternion).add(rig.at.wrist[i]);
      const shade = this.shades?.[i];
      if (shade) { shade.visible = mesh.visible; shade.position.copy(mesh.position); shade.quaternion.copy(mesh.quaternion); }
      (shade || mesh).castShadow = body.castShadow;
      if (mesh.visible) {
        this._fingers(i, body);
        this.bones[i].sleeve(_a.subVectors(rig.at.elbow[i], rig.at.wrist[i]).normalize().applyQuaternion(_q.copy(mesh.quaternion).invert()));
      }
    }
  }

  _fingers(i, { pose, time, wSwim, wrist }) {
    const g = this.grips[i], bones = this.bones[i], out = bones.pose, free = 1 - g.much;
    curled(out, pose.curl[i]);
    // no hand is held quite still, nor both of them alike
    for (let k = 0; k < 4; k++) {
      const own = (.030 * Math.sin(time * .37 + k * 1.9 + i * 2.6) + .016 * Math.sin(time * .83 + k * 2.7 + i) + (i ? -.03 : .035) * (k - 1.4)) * free;
      out[k * 4 + 1] += own; out[k * 4 + 2] += own * 1.3; out[k * 4 + 3] += own * .6;
    }
    if (wSwim > 0) blend(out, out, POSES.paddle, wSwim);
    if (g.much > 0) blend(out, out, g.shape, g.much);
    const point = i ? smoothstep(wrist.point.x, .15, .8) : 0;
    if (point > 0) blend(out, out, POSES.point, point);
    bones.set(out);
  }

  dispose() {
    for (const mesh of [...this.gloves, ...this.shades || []]) mesh.geometry.dispose();
    for (const { skeleton } of this.bones) skeleton.dispose();
    for (const arms of this.arms.values()) for (const arm of arms) arm.dispose();
    this.arms.clear();
    this.models.clear();
  }
}

const blank = new THREE.BufferGeometry();
blank.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
const STICK = new V(.335, .735, -.2), REST_ON = [.332, .772, -.025];   // and where a wrist is with the hand on an arm of the chair
const _a = new V(), _b = new V(), _p = new V(), _q = new Q(), _r = new Q(), _base = new Q(), _seat = new Q(), _m = new THREE.Matrix4(), _inverse = new THREE.Matrix4(), _euler = new THREE.Euler();
