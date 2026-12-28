// What is thrown up out of the water: drops, the ragged sheets they tear from, and
// the fine mist that hangs behind.
//
// A drop is told once where it starts and how fast, and flies by itself from there on
// the graphics card (materials/water-spray-wgsl.js): through air that holds small ones
// back, down to the water it came from.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';

const MOST = 12288, V = THREE.Vector3;
export const DROP = 0, CLUMP = 1, MIST = 2;
// how much the air holds each back, 1/s
const HELD = [.55, 1.1, 2.6];

export class WaterSpray {
  constructor(scene) {
    this.scene = scene; this.home = new V(); this.up = new V(0, 1, 0); this.planet = null; this.time = 0; this.next = 0; this.until = 0; this.low = MOST; this.high = 0;
    this.from = new Float32Array(MOST * 4); this.go = new Float32Array(MOST * 4); this.look = new Float32Array(MOST * 4);
    this.seed = 0x2c1b3c6d;
  }

  random() { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; this.seed = s; return (s >>> 0) / 4294967296; }

  #build() {
    if (this.mesh || !webgpuPort('water-spray')) return !!this.mesh;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.buffers = [['aFrom', this.from], ['aGo', this.go], ['aLook', this.look]].map(([name, array]) => { const a = new THREE.InstancedBufferAttribute(array, 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; });
    g.instanceCount = MOST; g.boundingSphere = new THREE.Sphere(new V(), 500);
    const V4 = () => ({ value: new THREE.Vector4() });
    this.uniforms = { uSun: V4(), uKey: V4(), uSky: V4(), uFall: V4() };
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    material.name = 'water-spray'; webgpuPort('water-spray')(material);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'water-spray'; this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.renderOrder = 28; this.mesh.visible = false;
    this.scene.add(this.mesh);
    return true;
  }

  clear() { this.look.fill(0); this.until = 0; this.low = 0; this.high = MOST; }

  begin(planet, dt, near) {
    if (planet !== this.planet || near && near.distanceToSquared(this.home) > 1e6) { this.planet = planet; if (near) { this.home.copy(near); this.up.copy(near).normalize(); } this.clear(); }
    this.time += dt;
    if (this.time > 4000) { this.time = 0; this.clear(); }
  }

  /** at: planet-local, go: metres a second, size: metres across, above: metres over the water it falls back on. */
  throw(kind, at, go, size, { above = 0, dense = 1, gravity = 9.81 }) {
    const n = this.next, k = 4 * n; this.next = (n + 1) % MOST;
    const held = HELD[kind] * (.7 + .6 * this.random()), rise = go.dot(this.up);
    // how long until it is back on the water
    let t = kind === MIST ? 1.1 + 1.3 * this.random() : (rise + Math.sqrt(Math.max(0, rise * rise + 2 * gravity * Math.max(0, above)))) / gravity;
    if (kind !== MIST) { const end = gravity / held; for (let i = 0; i < 3; i++) { const e = Math.exp(-held * t), y = above - end * t + (rise + end) * (1 - e) / held, v = (rise + end) * e - end; if (v < -.05) t = Math.max(.02, t - y / v); } t = Math.min(t, 6); }
    this.from[k] = at.x - this.home.x; this.from[k + 1] = at.y - this.home.y; this.from[k + 2] = at.z - this.home.z; this.from[k + 3] = this.time;
    this.go[k] = go.x; this.go[k + 1] = go.y; this.go[k + 2] = go.z; this.go[k + 3] = held;
    this.look[k] = t; this.look[k + 1] = size; this.look[k + 2] = kind + .999 * this.random(); this.look[k + 3] = dense;
    this.until = Math.max(this.until, this.time + t); this.low = Math.min(this.low, n); this.high = Math.max(this.high, n + 1);
  }

  /**
   * As much as a thing throws that goes through the surface. at: where, planet-local; go: how fast; wide: metres across it; many: how many drops;
   * out: how much of its speed goes to the sides, lift: and how much of it upward.
   */
  burst(at, go, wide, many, { out = .45, lift = .55, clumps = .10, mist = .02, size = 1, gravity = 9.81, carry = .5 } = {}) {
    if (!this.#build()) return;
    const whole = Math.floor(many) + (this.random() < many % 1 ? 1 : 0), { up } = this, fast = go.length();
    if (!whole) return;
    _e.crossVectors(Math.abs(up.y) < .9 ? _v.set(0, 1, 0) : _v.set(1, 0, 0), up).normalize(); _n.crossVectors(up, _e);
    _f.copy(go).addScaledVector(up, -go.dot(up)); const level = _f.length();
    for (let i = 0; i < whole; i++) {
      const a = this.random() * 6.2831853, r = Math.sqrt(this.random()) * wide, dice = this.random(), kind = dice < mist ? MIST : dice < mist + clumps ? CLUMP : DROP;
      _d.copy(_e).multiplyScalar(Math.cos(a)).addScaledVector(_n, Math.sin(a));
      // (it is pushed out ahead of what comes and to both its sides, hardly behind it)
      const ahead = level > .1 ? _d.dot(_f) / level : 0, how = (.35 + .65 * Math.max(0, .45 + .55 * ahead)) * fast;
      _p.copy(at).addScaledVector(_d, r);
      // most go low and slow, few high
      const eager = .22 + .78 * this.random() ** 1.5;
      _g.copy(_f).multiplyScalar(carry * (.4 + .6 * this.random())).addScaledVector(_d, how * out * eager * (.5 + this.random())).addScaledVector(up, how * lift * eager * (.45 + 1.1 * this.random()) + .15);
      if (kind === MIST) _g.multiplyScalar(.6);
      const s = kind === DROP ? (.0022 + .0052 * this.random() ** 3) * Math.sqrt(size) : kind === CLUMP ? (.035 + .10 * this.random()) * size : (.12 + .16 * this.random()) * size;
      this.throw(kind, _p, _g, s, { gravity, dense: kind === MIST ? .13 : 1 });
    }
  }

  /** One drop that falls off something. */
  burstless(at, go, size, above, gravity) { if (this.#build()) this.throw(DROP, at, go, size, { above, gravity }); }

  /** place: puts a planet-local point where it is drawn; turn: of the planet; light: as in landing-wash.js. */
  update(light, place, turn, gravity, airy = 1) {
    if (!this.mesh) return;
    this.mesh.visible = this.time < this.until;
    if (this.high > this.low) {
      const a = this.low * 4, n = (this.high - this.low) * 4;
      for (const b of this.buffers) { b.clearUpdateRanges(); b.addUpdateRange(a, n); b.needsUpdate = true; }
      this.low = MOST; this.high = 0;
    }
    if (!this.mesh.visible) return;
    place(this.home, this.mesh.position); this.mesh.quaternion.copy(turn); this.mesh.updateMatrixWorld(true);
    const u = this.uniforms;
    u.uSun.value.set(light.sun.x, light.sun.y, light.sun.z, airy); u.uKey.value.set(light.key.r, light.key.g, light.key.b, 0); u.uSky.value.set(light.sky.r, light.sky.g, light.sky.b, 0);
    u.uFall.value.set(-this.up.x * gravity, -this.up.y * gravity, -this.up.z * gravity, this.time);
  }
}
const _d = new V(), _e = new V(), _n = new V(), _f = new V(), _g = new V(), _p = new V(), _v = new V();
