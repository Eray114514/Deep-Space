// The flames of the suit's jets, one under each nozzle that the body has
// (explorer.glb: jet.back.*, jet.calf.*), and the light they throw on it.
import * as THREE from 'three';
import { Plumes } from '../rover/plume.js';
import { WheelDust } from '../rover/dust.js';
import { looseGround } from '../landing-wash.js';

export const NOZZLES = ['jet.back.L', 'jet.back.R', 'jet.calf.L', 'jet.calf.R'];
const SIZE = [0.082, 0.082, 0.056, 0.056], SHARE = [1, 1, 0.82, 0.82];
const HOIST = 0.35;       // the mouth of the hoist's own jets, which these are drawn after
// (the flame runs down its own -Y; a nozzle looks along its -Z)
const TURN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
const _p = new THREE.Vector3(), _s = new THREE.Vector3();

export class SuitPlumes {
  constructor(scene) { this.scene = scene; this.flames = null; this.root = null; this.nozzles = null; this.at = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }; }

  #find(root) {
    if (this.root === root) return this.nozzles; this.root = root;
    // (three takes the dots out of a node's name)
    this.nozzles = root ? NOZZLES.map((name) => root.getObjectByName(name) ?? root.getObjectByName(name.replaceAll('.', ''))) : null;
    if (this.nozzles?.some((n) => !n)) this.nozzles = null;
    return this.nozzles;
  }

  /** root: the body as it stands this frame, or null; power 0..1.5, or { back } where the legs' are shut; air: density; night 0..1; over: how high the eye, which is the middle of the scene, is over the ground; up: which way that is. */
  update(dt, root, power, air, night, over, up, layer = 0) {
    const back = power.back ?? power, only = power.back !== undefined; power = back; const nozzles = root && power > 0.01 ? this.#find(root) : null;
    if (!nozzles) { if (this.flames) for (const f of this.flames) f.update(dt, null, 0, 0, 0); return; }
    this.flames ??= NOZZLES.map((_, k) => new Plumes(this.scene, [[0, 0, 0]], { scale: nozzles[k].radius ? nozzles[k].radius / HOIST : SIZE[k], seed: k + 5, name: 'suit-plume', quick: 24 }));
    nozzles.forEach((n, k) => {
      n.updateWorldMatrix(true, false); n.matrixWorld.decompose(this.at.position, this.at.quaternion, _s); this.at.quaternion.multiply(TURN);
      const down = Math.max(0.15, -_p.set(0, -1, 0).applyQuaternion(this.at.quaternion).dot(up));
      this.flames[k].update(dt, only && k > 1 ? null : this.at, power * SHARE[k], air, night, Math.max(0.02, (over + this.at.position.dot(up)) / down), layer);
    });
  }
}

const REACHES = 3.4;      // metres down that they still stir the ground
const _up = new THREE.Vector3(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);

/** What they blow off the ground below: rolled outward in a ring, in a frame that stays where it was raised. */
export class SuitWash {
  constructor(scene) {
    this.dust = new WheelDust(scene); this.due = 0;
    this.frame = { planet: null, origin: new THREE.Vector3(), turn: new THREE.Quaternion() };
  }

  #lay(planet, dir, ground, sheet) {
    const { frame, dust } = this, at = _v.copy(dir).multiplyScalar(ground);
    if (frame.planet === planet && dust.live > 0 && at.distanceTo(frame.origin) < 40) return;
    frame.planet = planet; frame.origin.copy(at); frame.turn.setFromUnitVectors(Y, dir);
    dust.life.fill(0); dust.age.fill(0);
    dust.kind = looseGround(planet, _up.copy(dir), dust.colour);
    if (sheet) dust.colour.multiplyScalar(4.2);      // (lit through from every side, it stands out pale on the ground)
  }

  #ring(p, many, hard, high, sheet) {
    const { dust } = this;
    for (let k = 0; k < many; k++) {
      const a = Math.PI * 2 * (k + dust.random()) / many, c = Math.cos(a), s = Math.sin(a), r = 0.18 + 0.30 * dust.random(), v = hard * (0.7 + 0.6 * dust.random());
      // (with no air to roll it up it goes out flat and straight, far and fast)
      if (sheet) dust.puff(p.x + c * r * 2, p.y + 0.05, p.z + s * r * 2, c * v * 2.1, 0.5 + 1.1 * dust.random(), s * v * 2.1, Math.min(1, 0.6 + 0.5 * high), 0.9 + 0.7 * high);
      else dust.puff(p.x + c * r, p.y + 0.05, p.z + s * r, c * v, 0.15 + 0.4 * dust.random(), s * v, Math.min(1, 0.45 + 0.5 * high), 0.55 + 0.35 * high);
    }
  }

  /** at: the eye, about the planet's middle; over: how high that is above the ground; kicked: this frame; reach: metres down that the ground is stirred (further, where no air is in between); sheet: there is none. */
  update(dt, { planet, at, over, power, kicked, light, nav, gravity, reach = REACHES, sheet = false }) {
    const { dust, frame } = this, near = planet && power > 0.02 ? Math.max(0, 1 - (over - 1.6) / reach) : 0;
    if (near > 0) {
      _up.copy(at).normalize(); this.#lay(planet, _up, at.length() - over, sheet);
      const p = _v.copy(at).addScaledVector(_up, -over).sub(frame.origin).applyQuaternion(_q.copy(frame.turn).invert());
      if (kicked) this.#ring(p, 18, 5.2 * (0.5 + 0.5 * near), near, sheet);
      this.due += dt * (sheet ? 260 : 44) * near * Math.min(1, power);
      if (this.due >= 3) { const n = Math.floor(this.due); this.due -= n; this.#ring(p, n, 3.6 * near, 0.7 * near, sheet); }
    }
    if (!dust.mesh && !near) return;
    dust.update(dt, null, frame, light, gravity);
    if (!dust.mesh?.visible) return;
    frame.planet.localPositionToWorld(_v.copy(frame.origin), dust.mesh.position).sub(nav.pos);
    dust.mesh.quaternion.copy(frame.planet.frameOrientation).multiply(frame.turn);
    dust.mesh.updateMatrixWorld(true);
  }
}
