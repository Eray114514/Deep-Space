// The explorer on IBEX, for tools/ibex-lab.html: the game's own body, gloves and suit, laid by
// src/surface/ibex/rider.js.
import * as THREE from 'three';
import { Rig, Pose } from '/src/surface/explorer/rig.js';
import { explorerModel } from '/src/surface/explorer/model.js';
import { explorerSuitMaterial, explorerGloveMaterial } from '/src/surface/explorer/suit-finish.js';
import { GloveBones, curled, blend, toolPose, POSES } from '/src/surface/explorer/glove.js';
import { Rider } from '/src/surface/ibex/rider.js';
import { PARKED, beside, gettingOff, gettingOn, lying } from '/src/surface/ibex/steps.js';
import { ease } from '/src/surface/ibex/tricks.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { smoothstep } = THREE.MathUtils, _a = new V(), _q = new Q(), ZERO = new V();
/** Every bone of a hand on a grip as thick as a thumb; and two fingers let out along the brake. */
const GRIPS = toolPose({ fingers: [[1.08, 1.46, .46, .03], [1.18, 1.50, .55, .006], [1.20, 1.50, .52, -.02], [.98, 1.52, .48, -.055]], thumb: [[-.36, -.72, -.59], [-.02, -.66, -.75], [.30, -.10, -.95]] });
const COVERS = toolPose({ fingers: [[.62, .62, .34, .05], [.80, .92, .42, .012], [1.20, 1.50, .52, -.02], [.98, 1.52, .48, -.055]], thumb: [[-.36, -.72, -.59], [-.02, -.66, -.75], [.30, -.10, -.95]] });

export class Figure {
  constructor(scene, env) {
    this.root = new THREE.Group(); this.rig = new Rig(); this.root.add(...this.rig.bones); this.pose = new Pose(); this.rider = new Rider(); this.head = { position: new V(), quaternion: new Q() }; this.meshes = {}; this.gloves = []; this.hold = new Float32Array(28); scene.add(this.root);
    const m = this.material = explorerSuitMaterial(); m.envMap = env; m.envMapIntensity = 1.25; const { light: l } = m.userData; l.room.value = 1; l.sun.value = 1; for (const k of ['fill', 'rim', 'sky', 'gnd']) l[k].value.set(0, 0, 0); l.land.value.set(.40, .30, .21);
    this.ready = explorerModel().then((parts) => {
      for (const name of ['lower', 'arms', 'upper', 'pack']) { const mesh = this.meshes[name] = new THREE.SkinnedMesh(parts[name], m); mesh.name = `explorer-${name}`; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.castShadow = mesh.receiveShadow = true; mesh.bind(this.rig.skeleton, new THREE.Matrix4()); this.root.add(mesh); }
      const stuff = explorerGloveMaterial(m); stuff.envMap = env; stuff.envMapIntensity = 1.25; this.bones = [-1, 1].map((side) => new GloveBones(side));
      this.gloves = this.bones.map((bones, i) => { const mesh = new THREE.SkinnedMesh(parts.gloves.near[i], stuff); mesh.name = `explorer-glove-${i}`; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; bones.bind(mesh); this.root.add(mesh); return mesh; });
    });
  }

  update(dt, ride, floor) {
    const { steps, rider, pose } = this; rider.saddled = !steps; if (!steps) { rider.tips = 0; rider.update(dt, ride, pose, floor); this.lay(ride); return; }
    // on the way on or off it, as src/surface/ibex/run.js has it
    const how = this.how ||= {}, on = steps.kind === 'on', { see } = ride; steps.t += dt; if (!steps.lies) steps.lies = lying(_a.copy(see.at).clone(), see.turn, floor); (on ? gettingOn(steps.t, how) : gettingOff(steps.t, steps.lies.over, how));
    see.crank = on ? PARKED + (see.crank - PARKED) * ease(1.1, 1.75, steps.t) : see.crank + (PARKED - see.crank) * ease(.45, 1, steps.t); rider.tips = how.tips; rider.update(dt, ride, pose, floor); beside(pose, rider, ride, how, floor); this.lay(ride);
  }

  lay(ride) {
    const { rig, rider, root } = this; root.position.copy(rider.at); root.quaternion.copy(rider.turn); rig.lay(this.pose, ZERO, 0); const { bent } = this.material.userData.light; if (bent) bent.value.copy(rig.bent);
    this.gloves.forEach((mesh, i) => {
      mesh.quaternion.copy(rig.turn.hand[i]); mesh.position.set(0, 0, -.022).applyQuaternion(mesh.quaternion).add(rig.at.wrist[i]); const b = this.bones[i], shut = smoothstep(rider.grip[i], .62, .97);
      // the hand opens as it goes, and closes only when it is there
      curled(b.pose, this.pose.curl[i]); if (shut > 0) { blend(this.hold, GRIPS, COVERS, .35 + .65 * ride.brake); blend(b.pose, b.pose, this.hold, shut); } b.set(b.pose); b.sleeve(_a.subVectors(rig.at.elbow[i], rig.at.wrist[i]).normalize().applyQuaternion(_q.copy(mesh.quaternion).invert()));
    });
    root.updateMatrixWorld(true); rider.eyes(this.head, rig); this.head.seated = rider.seated.x * (1 - rider.calms);
  }
  /** What is not to be seen from inside the helmet. */
  within(on) { if (this.meshes.upper) this.meshes.upper.visible = this.meshes.pack.visible = !on; }
}
export { POSES };
