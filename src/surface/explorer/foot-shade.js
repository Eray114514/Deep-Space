// The light the wearer keeps from the ground: it goes dark round the soles, and
// softly under the whole of them. The sun has its own shadow; this is what is
// missing of the sky, or of the lamps of a deck, and what a boot seems to float without.
import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';

const HALF = [.44, .52], AHEAD = -.055;    // of a sheet, and the middle of a sole from its ankle
const LIFT = .012, { clamp } = THREE.MathUtils;
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);

export class FootShade {
  constructor() {
    const g = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(24), 3).setUsage(THREE.DynamicDrawUsage);
    // where on the sheet, in metres from the middle of the sole, and how dark it is
    this.plan = new THREE.BufferAttribute(new Float32Array(24), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.position); g.setAttribute('aPlan', this.plan);
    g.setIndex([0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7]);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3);
    const uniforms = { uDark: { value: 1 } }, material = new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false });
    material.name = 'explorer-foot-shade';
    webgpuPort('explorer-foot-shade')?.(material);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'explorer-foot-shade';
    this.mesh.castShadow = false; this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 1;
  }

  /** `boots` of the gait tell the ground, whose height is told from `level`; `ankles` where they are drawn. */
  update(boots, ankles, level, dark = 1) {
    this.mesh.visible = dark > .02 && !!webgpuPort('explorer-foot-shade');
    if (!this.mesh.visible) return;
    for (let i = 0; i < 2; i++) {
      const b = boots[i], a = ankles[i], ground = b.at.y - level, over = Math.max(0, a.y - ground - .10), near = Math.exp(-over / .05) * clamp(dark, 0, 1);
      _q.setFromAxisAngle(Y, b.dir).premultiply(b.tilt);
      for (let k = 0; k < 4; k++) {
        const x = (k & 1 ? 1 : -1) * HALF[0], z = (k & 2 ? 1 : -1) * HALF[1];
        _v.set(x, LIFT, z + AHEAD).applyQuaternion(_q);
        this.position.setXYZ(i * 4 + k, _v.x + a.x, _v.y + ground, _v.z + a.z);
        this.plan.setXYZ(i * 4 + k, x, z, near);
      }
    }
    this.position.needsUpdate = this.plan.needsUpdate = true;
  }
}
