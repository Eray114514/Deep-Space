// What the four engines of the hoist burn: a white core with its standing
// shocks where there is air, a long blue envelope round it, wide and thin where
// there is none. The hot air round it is bent by the wash (landing-wash.js).
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { liteCloudNoiseTexture } from '../cloud/lite-cloud-noise.js';

const MOUTH = .35;
const { clamp, smoothstep, lerp } = THREE.MathUtils;

export class Plumes {
  /** nozzles: the middle of each mouth, in the axes of the craft. scale: how large a mouth is beside the hoist's. quick: how fast they answer. */
  constructor(scene, nozzles, { scale = 1, seed = 0, name = 'stork-plume', quick = 6, long = 1, bright = 1 } = {}) { this.scene = scene; this.long = long; this.bright = bright; this.nozzles = nozzles; this.scale = scale; this.seed = seed; this.name = name; this.quick = quick; this.thrust = 0; this.time = 0; }

  #build() {
    if (this.mesh || !webgpuPort('rover-plume')) return !!this.mesh;
    const box = new THREE.BoxGeometry(1, 1, 1), n = box.attributes.position.count, at = [], nozzle = [], index = [];
    this.nozzles.forEach((p, k) => {
      at.push(...box.attributes.position.array);
      for (let i = 0; i < n; i++) nozzle.push(...p, k + this.seed);
      index.push(...Array.from(box.index.array, (i) => i + k * n));
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setAttribute('aNozzle', new THREE.Float32BufferAttribute(nozzle, 4)); g.setIndex(index);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 40);
    const V4 = () => ({ value: new THREE.Vector4() });
    this.uniforms = { uJet: V4(), uLook: V4(), uNoise: { value: liteCloudNoiseTexture() } };
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.FrontSide });
    material.name = 'rover-plume'; webgpuPort('rover-plume')(material);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = this.name; this.mesh.scale.setScalar(this.scale); this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.renderOrder = 29; this.mesh.visible = false;
    this.scene.add(this.mesh);
    return true;
  }

  /** root: the craft, or null when it is away; thrust 0..1.75; air: density, 1 at home; ground: metres to it the way they blow; layer: to be drawn in. */
  update(dt, root, thrust, air, night, ground, layer = 0) {
    if (!this.#build()) return;
    this.time = (this.time + dt) % 512;
    this.thrust = root ? this.thrust + (thrust - this.thrust) * Math.min(1, dt * this.quick) : 0;
    this.mesh.visible = !!root && this.thrust > .03;
    if (!this.mesh.visible) return;
    this.mesh.layers.set(layer);
    this.mesh.position.copy(root.position); this.mesh.quaternion.copy(root.quaternion); this.mesh.updateMatrixWorld(true);
    const thick = smoothstep(air, 0, .35), far = root.position.length();
    this.uniforms.uJet.value.set(this.thrust, (lerp(9, 2.4, thick) + lerp(7, 5.2, thick) * this.thrust) * this.long, this.time, thick);
    // seen from far off it is never less than a point of light
    this.uniforms.uLook.value.set(Math.max(1, far * .0013 / (MOUTH * this.scale)), this.bright * lerp(1, .17, clamp(night, 0, 1)), Math.max(.3, ground / this.scale), clamp(night, 0, 1));
  }
}
