import { Vector3 } from 'three';
import { smoothstep } from './noise.js';

// One discharge is shared by every pixel and by the return stroke. A
// run consists of a bounding sphere and 13 nodes (xyz, brightness).
// The first three form a continuous trunk sampled at equal axial spacing.
// Distances here and in the light integral are hundredths of the radius.
export const BOLT_RUNS = 8;
export const BOLT_STEPS = 12;
const stride = BOLT_STEPS + 2;
const trunkSteps = BOLT_STEPS * 3;
export const BOLT_ROWS = BOLT_RUNS * stride;

const axis = new Vector3(), side = new Vector3(), normal = new Vector3();
const point = new Vector3(), start = new Vector3(), direction = new Vector3();
function node(i) {
  return 4 * (i + Math.min(2, Math.floor(i / BOLT_STEPS)) * 2 + 1);
}

export function strike(data, flash, random) {
  axis.set(flash.x + .44, flash.y + .62, flash.z - .32).normalize();
  side.set(0, 1, 0);
  if (Math.abs(axis.y) > .89) side.set(1, 0, 0);
  side.cross(axis).normalize();
  normal.crossVectors(axis, side);
  const phase = random() * Math.PI * 2;
  for (let i = 0; i <= trunkSteps; i++) {
    const t = i / trunkSteps, h = 1.24 * (t - .5);
    const x = .083 * Math.sin(8.7 * t + phase) + .038 * Math.sin(21.3 * t + phase * 3) + .057 * (random() - .5);
    const y = .112 * Math.cos(9.3 * t + phase * 2) + .035 * Math.cos(18.8 * t) + .058 * (random() - .5);
    const offset = node(i);
    point.copy(axis).multiplyScalar(h).addScaledVector(side, x).addScaledVector(normal, y).toArray(data, offset);
    data[offset + 3] = (1 - smoothstep(.31, .62, Math.abs(h))) * (.64 + .57 * random());
    if (i && i < trunkSteps && i % BOLT_STEPS === 0) data.copyWithin(offset - 8, offset, offset + 4);
  }

  for (let j = 3; j < BOLT_RUNS; j++) {
    const k = j - 3;
    const root = node(5 + k * 5 + Math.floor(4 * random()));
    start.fromArray(data, root);
    const angle = phase + 2.4 * k + random() * .91;
    const power = .20 + .46 * random();
    const length = .19 + .27 * random();
    direction.copy(axis).multiplyScalar((k < 2 ? -1 : 1) * (.14 + .28 * random()))
      .addScaledVector(side, length * Math.cos(angle)).addScaledVector(normal, length * Math.sin(angle));
    for (let i = 0; i <= BOLT_STEPS; i++) {
      const t = i / BOLT_STEPS;
      const offset = (j * stride + 1 + i) * 4;
      const bend = .068 * Math.sin(7.5 * t + angle) * Math.sin(t * Math.PI);
      const scatter = i ? .063 : 0;
      point.copy(start).addScaledVector(direction, t).addScaledVector(side, bend + scatter * (random() - .5))
        .addScaledVector(normal, .67 * bend + scatter * (random() - .5)).toArray(data, offset);
      data[offset + 3] = power * (1 - t * t) * (.57 + .64 * random());
    }
  }

  for (let j = 0; j < BOLT_RUNS; j++) {
    const b = j * stride * 4;
    start.fromArray(data, b + 4).lerp(point.fromArray(data, b + 4 * (stride - 1)), .5).toArray(data, b);
    let r2 = 0;
    for (let i = 1; i < stride; i++) r2 = Math.max(r2, point.fromArray(data, b + 4 * i).distanceToSquared(start));
    data[b + 3] = Math.sqrt(r2) + .15;
  }
}
