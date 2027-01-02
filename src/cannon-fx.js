// What is seen of the ship's gun: the slugs on their way, the fire at the muzzles, and what
// flies, glows and smokes where one strikes. Each of them is thrown once, in numbers, and the
// shader (webgpu/world/materials/cannon-wgsl.js) follows it from there. All of it stands in the
// frame of the world that the ship goes along with, so that nothing is left behind by it.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';

export const KIND = { slug: 0, muzzle: 1, spark: 2, flash: 3, ember: 4, dust: 5 };
const COUNT = 900, FARTHEST = 20000;
const STREAMS = ['aFrom', 'aGo', 'aSide', 'aLook'];

export class CannonFx {
  constructor(scene) {
    this.scene = scene; this.mesh = null; this.time = 0; this.until = 0; this.next = 0;
    this.anchor = new THREE.Vector3(); this.body = null; this.turns = new Uint32Array(COUNT);
    this.uniforms = { uNow: { value: new THREE.Vector4(0, 1, 0, 0) }, uSoil: { value: new THREE.Vector4(.3, .28, .25, 1) } };
  }

  build() {
    if (this.mesh) return this.mesh;
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.data = STREAMS.map(n => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, a);
      return a;
    });
    g.instanceCount = COUNT;
    const material = new THREE.ShaderMaterial({ name: 'ship cannon', uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    material.forceSinglePass = true;
    webgpuPort('ship-cannon')?.(material);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'Ship cannon'; this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 6;
    this.scene.add(this.mesh);
    return this.mesh;
  }

  clear() {
    for (const a of this.data ?? []) { a.array.fill(0); a.needsUpdate = true; }
    for (let i = 0; i < COUNT; i++) this.turns[i]++;
    this.time = this.until = 0;
  }

  // Before anything is thrown: in which world, and about which place in it (its own frame, metres).
  stand(body, at) {
    this.build();
    const idle = this.time >= this.until;
    if (body !== this.body || idle || this.anchor.distanceToSquared(at) > FARTHEST * FARTHEST) { this.clear(); this.body = body; this.anchor.copy(at); }
  }

  /** `from` in the world's frame, `go` metres a second; `side` and `hold` mean something else for each kind. */
  throw(kind, { from, go = null, size, life, lot, strength = 1, side = null, hold = 0, age = 0 }) {
    const slot = this.next, o = slot * 4, [a, b, c, d] = this.data; this.next = (slot + 1) % COUNT;
    a.array.set([from.x - this.anchor.x, from.y - this.anchor.y, from.z - this.anchor.z, this.time - age], o);
    b.array.set([go?.x ?? 0, go?.y ?? 0, go?.z ?? 0, size], o);
    c.array.set([side?.x ?? 0, side?.y ?? 0, side?.z ?? 0, hold], o);
    d.array.set([kind, life, lot, strength], o);
    for (const s of this.data) s.needsUpdate = true;
    this.until = Math.max(this.until, this.time + life);
    const turn = ++this.turns[slot];
    return { end: () => { if (this.turns[slot] === turn) { d.array[o + 1] = 0; d.needsUpdate = true; } } };
  }

  /** Once a frame, when the eye stands where it will be drawn from. `gain` is light for the exposure there is. */
  update(dt, { eye, gain }) {
    if (!this.mesh) return;
    this.time += dt;
    this.mesh.visible = this.time < this.until;
    if (!this.mesh.visible) return;
    this.uniforms.uNow.value.set(this.time, gain, 0, 0);
    const { mesh, body, anchor } = this;
    if (body) { body.localPositionToWorld(anchor, mesh.position).sub(eye); mesh.quaternion.copy(body.frameOrientation); }
    else { mesh.position.copy(anchor).sub(eye); mesh.quaternion.identity(); }
    mesh.updateMatrixWorld(true);
  }
}
