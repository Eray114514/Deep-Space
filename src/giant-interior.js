import { Vector3, Vector4 } from 'three';
import { WEATHER_LENGTH } from './universe-scale.js';
import { smoothstep } from './noise.js';
import { makeRng } from './rng.js';
import { BOLT_ROWS, strike } from './giant-lightning.js';

// A discharge illuminates a finite region of the medium. Choose a nearby
// cell once at ignition. Neither the camera nor G carries the light along.
// Time runs with the simulation (including pause and photo freeze).
export class GiantInterior {
  constructor(seed, radius) {
    this.random = makeRng(seed + ':giant-convection');
    this.radius = radius;
    this.localLength = Math.min(WEATHER_LENGTH, radius);
    this.channel = new Float32Array(4 * BOLT_ROWS);
    this.branchRandom = makeRng(seed + ':giant-lightning');
    this.flow = this.random() * Math.PI * 2;
    this.delay = 1.4 + this.random() * 2;
    this.age = 2;
    this.flash = new Vector4(0, 0, 0, 0);
    this.source = new Vector3();
    this.direction = new Vector3();
    this.distance = this.light = this.energy = 0;
  }

  advance(dt, eye, dim = false) {
    const depth = eye ? 1 - eye.length() / this.radius : -1;
    const strength = smoothstep(-.006, .021, depth) * (1 - smoothstep(.19, .48, depth));
    this.flow = (this.flow + dt * .044) % (2 * Math.PI);
    this.flash.w = this.light = this.energy = 0;
    this.age += dt;
    if (strength <= 0) {
      this.age = 2;
      return;
    }
    this.delay -= dt * (.55 + .45 * strength);
    if (this.delay <= 0) {
      this.age = -this.delay;
      this.delay = 4.2 + 4.7 * this.random();
      const longitude = this.random() * 2 * Math.PI;
      const y = 2 * this.random() - 1, r = Math.sqrt(1 - y * y);
      this.source.set(r * Math.cos(longitude), y, r * Math.sin(longitude))
        .multiplyScalar(this.localLength * (.008 + .009 * this.random())).add(eye)
        .clampLength(0, this.radius - .007 * this.localLength);
      this.flash.set(this.source.x / this.radius, this.source.y / this.radius, this.source.z / this.radius, 0);
      strike(this.channel, this.flash, this.branchRandom);
    }
    if (this.age >= 1.25) return;
    const t = this.age;
    const onset = smoothstep(0, .105, t);
    const decay = 1 - smoothstep(.1, .52, t);
    const roll = .41 * smoothstep(.3, .46, t) * (1 - smoothstep(.47, 1.25, t));
    this.distance = this.direction.subVectors(this.source, eye).length();
    this.direction.normalize();
    this.energy = strength * (onset * decay + roll) * (1 - smoothstep(.02, .055, this.distance / this.localLength));
    this.flash.w = this.energy * (dim ? .095 : 1);
    this.light = this.flash.w / (1 + (this.distance / (.012 * this.localLength)) ** 2);
  }

  // Large overturning cells, sampled in body coordinates even at zero
  // radius. Only the upper envelope inherits shear from the surface jets.
  sample(local, air) {
    const scale = 1 / this.radius, depth = -air.height * scale;
    const upper = 1 - smoothstep(.01, .12, depth);
    const dense = smoothstep(.08, .68, depth);
    const core = smoothstep(.68, .99, depth);
    const x = local.x * scale, y = local.y * scale, z = local.z * scale;
    const roll = Math.sin(61 * x + 17 * z + this.flow + 2.2 * Math.cos(y * 38 - this.flow));
    const lift = Math.cos(47 * y - 32 * z + 25 * x - this.flow + 1.64 * roll);
    const churn = .5 + .5 * roll * lift;
    const speed = (1 - upper) * (1 - core) * (145 - 73 * dense);
    air.wind.multiplyScalar(upper);
    air.wind.x += (lift * x - roll * z) * speed;
    air.wind.y += (lift * y + roll * .36) * speed;
    air.wind.z += (lift * z + roll * x) * speed;
    air.shearLoad = air.immersion * (upper * Math.min(1, .22 + .35 * Math.abs(air.shear) + .36 * air.wall)
      + (1 - upper) * (.25 + .73 * churn) * (1 - .74 * core));
    air.pressure = air.immersion * (.12 + .56 * dense + .32 * core);
    air.heat = smoothstep(.19, .78, depth + .034 * lift) * (.48 + .36 * churn + .16 * core);
    air.flash = this.light;
  }
}
