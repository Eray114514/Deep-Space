// The light the pair keeps from what it stands on: the ground goes dark round
// the tyres and the feet, and softly under the bellies. The sun has its own
// shadow; this is what is missing of the sky, or of the lamps in a hall's roof.
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { AXLES, TRACK } from './chassis.js';
import { DOCK } from './dock.js';

const HALF = [4.6, 6.4], FEET = [2.45, 2.95], ACROSS = 20, ALONG = 28;
// out of doors it is laid three times, one over the other: grass stands up into it
const SHELLS = [[.035, .46], [.13, .32], [.25, .22]];
const { clamp, smoothstep, lerp } = THREE.MathUtils;
const _way = new THREE.Vector3();
const f = (v) => v.toFixed(3);

/** Share of the light let through to the point p of the ground, in the car's own axes. The same text in both languages. */
export const shadeBody = (vec) => {
  const soft = (x, z, w, l, blur) => `sh(abs(p - ${vec}(${f(x)}, ${f(z)})) - ${vec}(${f(w)}, ${f(l)}), ${f(blur)})`;
  const sum = (list) => `min(1.0, ${list.join(' + ')})`;
  const tyres = sum(AXLES.map((z) => soft(TRACK, z, .11, .09, .115))), wide = sum(AXLES.map((z) => soft(TRACK, z, .16, .30, .34)));
  const feet = sum([-1, 1].map((s) => soft(FEET[0], DOCK.z + s * FEET[1], .15, .19, .10)));
  return `(1.0 - 0.80 * ${tyres}) * (1.0 - 0.42 * ${wide}) * (1.0 - 0.58 * ${soft(0, .1, .95, 2.75, .62)}) * (1.0 - uAmount.y * 0.86 * ${feet}) * (1.0 - uAmount.y * 0.24 * ${soft(0, DOCK.z, .9, 3.0, 1.35)})`;
};

/** aPlan: where in the car's axes, and which share of the whole this shell keeps back. */
function sheet(across, along, shells) {
  const plan = [], index = [];
  for (const [, part] of shells) {
    const first = plan.length / 3;
    for (let j = 0; j <= along; j++) for (let i = 0; i <= across; i++) plan.push((i / across * 2 - 1) * HALF[0], (j / along * 2 - 1) * HALF[1], part);
    for (let j = 0; j < along; j++) for (let i = 0; i < across; i++) { const k = first + j * (across + 1) + i; index.push(k, k + across + 1, k + 1, k + 1, k + across + 1, k + across + 2); }
  }
  const g = new THREE.BufferGeometry(), at = new Float32Array(plan.length);
  for (let i = 0; i < plan.length; i += 3) { at[i] = plan[i]; at[i + 2] = plan[i + 1]; }
  g.setAttribute('position', new THREE.BufferAttribute(at, 3)); g.setAttribute('aPlan', new THREE.BufferAttribute(new Float32Array(plan), 3)); g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 9);
  return g;
}

export class Shade {
  #mesh(geometry) {
    const uniforms = { uAmount: { value: new THREE.Vector4(1, 1, 0, 0) } };
    const material = new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false,
      vertexShader: 'attribute vec3 aPlan; varying vec3 v; void main() { v = aPlan; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec4 uAmount; varying vec3 v; float sh(vec2 d, float b) { float r = length(max(d, 0.0)) / b; return exp(-r * r); }
        void main() { vec2 p = vec2(abs(v.x), v.y); gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - pow(max(1e-3, ${shadeBody('vec2')}), uAmount.x * v.z)); }` });
    material.name = 'rover-shade'; webgpuPort('rover-shade')?.(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'rover-shade'; mesh.castShadow = false; mesh.renderOrder = 1; mesh.frustumCulled = false;
    return mesh;
  }

  /** On the flat deck of `group`, under the middle of the car: both of them stand there. */
  lay(group, position, quaternion) {
    this.deck ??= this.#mesh(sheet(1, 1, [[0, 1]]));
    group.add(this.deck);
    this.deck.material.uniforms.uAmount.value.set(1.8, 1, 0, 0);
    this.deck.position.copy(position); this.deck.quaternion.copy(quaternion); this.deck.updateMatrixWorld(true);
  }

  lift() { this.deck?.removeFromParent(); }

  /** Over the land under the car; returns the mesh to be put on `patch`, or null. */
  drape(scene, chassis, patch, light) {
    if (!chassis) { if (this.land) this.land.visible = false; return null; }
    if (!this.land) { this.land = this.#mesh(sheet(ACROSS, ALONG, SHELLS)); this.land.geometry.attributes.position.setUsage(THREE.DynamicDrawUsage); scene.add(this.land); this.laid = new THREE.Vector3(1e9, 0, 0); this.course = 9; this.age = 0; }
    const { land } = this, { x, y, z } = chassis.position;
    _way.set(0, 0, -1).applyQuaternion(chassis.quaternion);
    const turn = Math.atan2(-_way.x, -_way.z), c = Math.cos(turn), s = Math.sin(turn);
    // the sun fills in most of it, and it is gone when the car leaves the ground
    const sum = (k) => k.r + k.g + k.b, sky = sum(light.sky), key = sum(light.key);
    land.material.uniforms.uAmount.value.set(lerp(.55, 1, sky / Math.max(1e-6, sky + .5 * key)) * (1 - smoothstep(y - patch.height(x, z), .3, 1.4)), 0, 0, 0);
    land.visible = land.material.uniforms.uAmount.value.x > .02;
    // (the land it lies on is drawn anew as the eye comes nearer, under a car that stands)
    if (land.visible && (++this.age % 24 === 0 || (x - this.laid.x) ** 2 + (z - this.laid.z) ** 2 > .0004 || Math.abs(turn - this.course) > .004 || this.under !== patch.origin.x + patch.origin.y)) {
      this.laid.set(x, 0, z); this.course = turn; this.under = patch.origin.x + patch.origin.y;
      const { position, aPlan } = land.geometry.attributes, n = (ACROSS + 1) * (ALONG + 1);
      for (let i = 0; i < n; i++) {
        const u = aPlan.getX(i), v = aPlan.getY(i), px = x + u * c + v * s, pz = z - u * s + v * c, h = patch.height(px, pz);
        SHELLS.forEach(([up], k) => position.setXYZ(i + k * n, px, h + up, pz));
      }
      position.needsUpdate = true;
    }
    return land;
  }
}
