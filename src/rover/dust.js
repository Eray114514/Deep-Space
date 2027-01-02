// What six wheels throw up and leave hanging behind them. Puffs live in the
// machine's own patch of ground, so they stay where they were raised.
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { liteCloudNoiseTexture } from '../cloud/lite-cloud-noise.js';
import { raisedAt, snowShare } from './raised.js';

const MANY = 220;
const { clamp, smoothstep } = THREE.MathUtils;
// how much there is of it, how big a puff gets, how long it hangs, how fast it rises
const KINDS = { sand: [1, 2.6, 3.4, .5], soil: [.7, 2.2, 2.8, .45], snow: [1.3, 2.3, 2.5, .3], regolith: [.8, .9, 1.7, 0], grass: [.10, 1.2, 1.4, .3], wood: [.16, 1.3, 1.5, .3], rock: [.16, 1.4, 1.8, .4], water: [.9, .95, .85, 0], spray: [1, 1.0, 1.15, 0], grain: [1, .060, 1.0, 0] };

export class WheelDust {
  constructor(scene, { count = MANY, kind = 'soil' } = {}) {
    this.scene = scene; this.count = count;
    this.at = new Float32Array(count * 4); this.look = new Float32Array(count * 4); this.tint = new Float32Array(count * 4);
    this.speed = new Float32Array(count * 3); this.age = new Float32Array(count); this.life = new Float32Array(count); this.grown = new Float32Array(count); this.floor = new Float32Array(count); this.dense = new Float32Array(count); this.fall = new Float32Array(count);
    this.next = 0; this.due = new Float32Array(6); this.live = 0; this.seed = 0x1b7f3a; this.kind = kind; this.colour = new THREE.Color(.3, .24, .18);
    this.under = Array.from({ length: 6 }, () => ({ at: new THREE.Vector3(), kind, soil: new THREE.Color(), white: null, cover: 0 })); this.turn = 0; this.planet = null;
    this.open = 1; this.ray = 0; this.clear = 1; this.rise = null;      // how the ground climbs along x and z, for what is thrown down a hill
  }

  random() { let s = this.seed; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (this.seed = s >>> 0) / 4294967296; }

  #build() {
    if (this.mesh || !webgpuPort('rover-dust')) return !!this.mesh;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aAt', this.atBuffer = new THREE.InstancedBufferAttribute(this.at, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aLook', this.lookBuffer = new THREE.InstancedBufferAttribute(this.look, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aTint', this.tintBuffer = new THREE.InstancedBufferAttribute(this.tint, 4).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = this.count; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 200);
    const V4 = () => ({ value: new THREE.Vector4() });
    this.uniforms = { uSun: V4(), uKey: V4(), uSky: V4(), uRise: V4(), uNoise: { value: liteCloudNoiseTexture() } };
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    material.name = 'rover-dust'; webgpuPort('rover-dust')(material);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'rover-dust'; this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.renderOrder = 27; this.mesh.visible = false;
    this.scene.add(this.mesh);
    return true;
  }

  puff(x, y, z, vx, vy, vz, dense, size = 1, kind = this.kind, colour = this.colour) {
    const [, big, hangs, rises] = KINDS[kind], n = this.next, k = 4 * n, j = 3 * n;
    this.next = (n + 1) % this.count;
    this.at[k] = x; this.at[k + 1] = y; this.at[k + 2] = z; this.at[k + 3] = .16;
    this.look[k + 1] = this.random(); colour.toArray(this.tint, k);
    this.speed[j] = vx; this.speed[j + 1] = vy + rises * .6; this.speed[j + 2] = vz;
    this.age[n] = 0; this.life[n] = hangs * (.7 + .6 * this.random()); this.grown[n] = big * size * (.65 + .6 * this.random()); this.floor[n] = y; this.dense[n] = dense;
    this.fall[n] = rises ? 0 : 1;
  }

  /** The frame it lives in has been laid anew. */
  relay(turn) {
    for (let n = 0; n < this.count; n++) {
      if (this.life[n] <= this.age[n]) continue;
      _p.fromArray(this.at, 4 * n); const rise = _p.y - this.floor[n]; turn.place(_p).toArray(this.at, 4 * n); this.floor[n] = _p.y - rise;
      turn.way(_p.fromArray(this.speed, 3 * n)).toArray(this.speed, 3 * n);
    }
  }

  update(dt, chassis, patch, light, gravity) {
    if (!this.#build()) return;
    if (chassis && patch.planet) this.#under(dt, chassis, patch);
    const air = this.kind !== 'regolith';                    // (there is none on any of it, or on all)
    if (dt > 0 && chassis && !chassis.asleep) chassis.wheels.forEach((w, i) => {
      if (!w.contact) return;
      const going = Math.abs(w.omega * .62), spin = Math.abs(w.omega * .62 - w.speed), wet = patch.water(w.point.x, w.point.z) - w.point.y;
      const about = this.under[i], [much] = KINDS[about.cover > .5 ? 'snow' : about.kind];
      const raise = wet > .03 ? .35 * smoothstep(going, 1, 7) * (1 - smoothstep(wet, .5, .9)) : much * (smoothstep(going, 2.5, 14) * (w.axle === 2 ? 1 : .55) + 1.1 * w.slip * smoothstep(going, .6, 4) + .8 * smoothstep(spin, 1, 5));
      this.due[i] += dt * raise * (wet > .03 ? 26 : 13);
      while (this.due[i] >= 1) {
        this.due[i]--;
        _f.set(0, 0, 1).applyQuaternion(chassis.quaternion);
        const back = .25 * going * Math.sign(w.omega || 1), a = (this.random() - .5) * 1.6;
        // each puff has the colour of the very place it comes from; what is fine enough to hang is paler than what it was ground from
        const share = wet > .03 ? 0 : snowShare(about, patch.toLocal(w.point, _p)), kind = wet > .03 ? 'water' : share > .5 ? 'snow' : about.kind;
        if (wet > .03) _c.setRGB(.80, .84, .86); else _c.setRGB(about.soil.r ** .8, about.soil.g ** .8, about.soil.b ** .8); if (share > 0) _c.lerp(about.white, share);
        this.puff(w.point.x + _f.x * .35 + (this.random() - .5) * .3, w.point.y + .10 + Math.max(0, wet), w.point.z + _f.z * .35 + (this.random() - .5) * .3,
          _f.x * back + a * -_f.z + chassis.velocity.x * .16, .35 + (air ? .045 : .13) * going * (1 + this.random()), _f.z * back + a * _f.x + chassis.velocity.z * .16, Math.min(1, .35 + raise * .5), .7 + going * .035, kind, _c);
      }
    });
    this.live = 0;
    for (let n = 0; n < this.count; n++) {
      const k = 4 * n, j = 3 * n;
      if (this.life[n] <= this.age[n]) { this.at[k + 3] = 0; this.look[k] = 0; continue; }
      this.live++;
      this.age[n] += dt;
      const u = clamp(this.age[n] / this.life[n], 0, 1), hold = this.fall[n] ? .12 : 2.2;
      for (let c = 0; c < 3; c++) this.speed[j + c] *= Math.exp(-dt * hold);
      if (this.fall[n]) this.speed[j + 1] -= gravity * dt; else this.speed[j + 1] += (.28 - this.speed[j + 1]) * Math.min(1, dt * .8);
      if (air) this.speed[j] += dt * .35;                    // what wind there is
      for (let c = 0; c < 3; c++) this.at[k + c] += this.speed[j + c] * dt;
      if (this.rise) this.floor[n] += (this.rise.x * this.speed[j] + this.rise.z * this.speed[j + 2]) * dt;
      const small = Math.min(.16, this.grown[n] * .6); this.at[k + 3] = small + (this.grown[n] - small) * (1 - (1 - u) ** 2.4);
      this.at[k + 1] = Math.max(this.at[k + 1], this.floor[n] + this.at[k + 3] * .28);
      this.look[k] = this.dense[n] * smoothstep(u, 0, .06) * (1 - u) ** 1.5 * (.30 + .5 / (1 + this.at[k + 3]));
      this.look[k + 2] = u; this.look[k + 3] = this.at[k + 1] - this.floor[n];
    }
    const first = !this.mesh.visible; this.mesh.visible = this.live > 0;
    if (!this.mesh.visible) return;
    this.atBuffer.needsUpdate = this.lookBuffer.needsUpdate = this.tintBuffer.needsUpdate = true;
    const u = this.uniforms; u.uRise.value.set(this.rise?.x || 0, this.rise?.z || 0, 0, 0);
    u.uSun.value.set(light.sun.x, light.sun.y, light.sun.z, air ? 1 : 0);
    // the lower the sun stands, the longer is its way through all the dust before the side one sees
    const high = _p.set(0, 1, 0).applyQuaternion(this.mesh.quaternion).dot(light.sun);
    if (chassis && patch.planet) {
      // (nobody has looked since the last of it settled: all the way at once)
      if (first) { this.ray = 0; for (let k = 0; k < 15; k++) this.#sunOver(0, chassis, patch, light, high); this.open = this.clear; }
      else this.#sunOver(dt, chassis, patch, light, high);
    }
    u.uKey.value.set(light.key.r, light.key.g, light.key.b, .55 + .45 * smoothstep(high, 0, .40)).multiply(_v4.set(this.open, this.open, this.open, 1)); u.uSky.value.set(light.sky.r, light.sky.g, light.sky.b, 0);
  }

  /** What the wheels stand on, one of them at a time; and the colour of all that is thrown, as it settles on the car. */
  #under(dt, chassis, patch) {
    const { planet } = patch, fresh = this.planet !== planet, i = this.turn = (this.turn + 1) % 6, about = this.under[i], w = chassis.wheels[i];
    if (fresh) {
      this.planet = planet; raisedAt(planet, patch.toLocal(chassis.position, _p), about);
      for (const u of this.under) { u.at.copy(_p); u.kind = about.kind; u.soil.copy(about.soil); u.white = about.white; u.cover = about.cover; }
      this.#mean(this.colour);
    } else if (w.contact && about.at.distanceToSquared(patch.toLocal(w.point, _p)) > .5) { about.at.copy(_p); raisedAt(planet, _p, about); }
    this.kind = about.kind;
    this.colour.lerp(this.#mean(_c), 1 - Math.exp(-dt * Math.abs(chassis.speed) / 45));
  }
  #mean(out) {
    out.setRGB(0, 0, 0);
    for (const { soil, white, cover } of this.under) for (const k of ['r', 'g', 'b']) out[k] += (soil[k] + (white[k] - soil[k]) * cover) / 6;
    return out;
  }

  /** Whether a low sun gets to it over the land: one place on its way there a frame. */
  #sunOver(dt, chassis, patch, light, high) {
    if (high > .45) this.clear = 1; else {
      const { planet } = patch, far = 14 * 1.55 ** this.ray, from = patch.toLocal(chassis.position, _p);
      _f.copy(light.sun).applyQuaternion(_q.copy(this.mesh.quaternion).invert()).applyQuaternion(patch.turn); from.addScaledVector(_f, far); const r = from.length();
      this.least = Math.min(this.ray ? this.least : 9, (r + 1 - planet.R - planet.height(from.divideScalar(r), planet.fullMaxFreq)) / far);
      if (++this.ray > 14) { this.ray = 0; this.clear = smoothstep(this.least, -.012, .012); }
    }
    this.open += (this.clear - this.open) * Math.min(1, dt * 2.5);
  }
}
const _p = new THREE.Vector3(), _f = new THREE.Vector3(), _c = new THREE.Color(), _q = new THREE.Quaternion(), _v4 = new THREE.Vector4();
