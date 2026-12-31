import * as THREE from 'three';
import { Simplex } from './noise.js';
import { makeRng } from './rng.js';

// Farther off than this many of its own radii a rock is drawn as a lit ball of a few pixels.
export const FAR_RATIO = 250;
// How far off, in its own radii, each step of detail begins. A step starts out exactly in
// the shape of the coarser one and grows into its own, so no change of mesh is ever seen.
export const DETAIL = [FAR_RATIO, 88, 36, 14.5, 6.2];
export { HULL_COUNT as HULLS } from './ring-rock-form.js';

// A lump of ice that has been broken more than once: flat faces where it split, dents
// where it was struck, and the roughness of its grain on top.
export function rockShape(seed) {
  const rand = makeRng('ring-hull:' + seed), noise = new Simplex(makeRng('ring-grain:' + seed));
  const dir = () => { const z = 2 * rand() - 1, a = rand() * Math.PI * 2, s = Math.sqrt(1 - z * z); return [s * Math.cos(a), z, s * Math.sin(a)]; };
  const faces = Array.from({ length: 14 }, () => [...dir(), .68 + .34 * rand()]);
  const dents = Array.from({ length: 6 }, () => [...dir(), .22 + .4 * rand(), .035 + .06 * rand()]);
  return (x, y, z) => {
    let r = 1.05 + .22 * noise.noise(x * .95 + 7, y * .95, z * .95);
    const warp = .06 * noise.noise(x * 2.3, y * 2.3 + 5, z * 2.3);
    for (const [a, b, c, d] of faces) {
      const facing = a * x + b * y + c * z;
      if (facing < .3) continue;
      // (a rounded least of two: the edges are worn)
      const cut = (d + warp) / facing, k = .045, h = Math.max(k - Math.abs(r - cut), 0) / k;
      r = Math.min(r, cut) - h * h * k * .25;
    }
    for (const [a, b, c, wide, deep] of dents) {
      const away = Math.acos(Math.min(1, a * x + b * y + c * z)) / wide;
      if (away < 1.35) r -= away < 1 ? deep * (1 - away * away) * (1 - .2 * away) : 0;
      if (away > .7 && away < 1.35) r += deep * .22 * (1 - Math.abs(away - 1.02) / .33);
    }
    const seam = noise.noise(x * 2.7, y * 2.7, z * 2.7), pit = noise.noise(x * 6.3, y * 6.3, z * 6.3), grit = noise.noise(x * 15, y * 15, z * 15);
    // Some sides are rubble and others clean breaks, with a crack here and there.
    const loose = Math.min(1, Math.max(0, .5 + 1.1 * noise.noise(x * 1.25, y * 1.25 + 9, z * 1.25))), rough = .22 + .78 * loose * loose;
    const crack = Math.max(0, 1 - 5 * Math.abs(noise.noise(x * 1.9 + 3, y * 1.9, z * 1.9) + .12 * pit));
    return r * (1 - .075 * Math.abs(seam) - .026 * crack * crack + rough * (.027 * pit + .012 * grit));
  };
}

const mean = (list, a, b) => [0, 1, 2].map(k => (list[a * 3 + k] + list[b * 3 + k]) * .5);
function unit(v) { const n = 1 / Math.hypot(...v); return v.map(c => c * n); }

// One shape in all its steps of detail, made one at a time when asked for.
export class HullSet {
  constructor(seed) {
    this.shape = rockShape(seed);
    this.steps = [];
    const base = new THREE.IcosahedronGeometry(1, 0).attributes.position, ids = new Map(), dirs = [], index = [];
    for (let i = 0; i < base.count; i++) {
      const v = unit([base.getX(i), base.getY(i), base.getZ(i)]), key = v.map(c => c.toFixed(4)).join();
      if (!ids.has(key)) { ids.set(key, ids.size); dirs.push(...v); }
      index.push(ids.get(key));
    }
    this.dirs = dirs; this.index = index;
    for (const _ of this.#place());
  }

  // Positions and normals of the lattice as it stands.
  *#place() {
    const { dirs, index, shape } = this, position = new Float32Array(dirs.length);
    for (let i = 0; i < dirs.length; i += 3) {
      const r = shape(dirs[i], dirs[i + 1], dirs[i + 2]);
      for (let k = 0; k < 3; k++) position[i + k] = dirs[i + k] * r;
      if (i % 768 === 0) yield;
    }
    const g = new THREE.BufferGeometry();
    g.setIndex(index); g.setAttribute('position', new THREE.BufferAttribute(position, 3)); g.computeVertexNormals();
    this.position = position; this.normal = g.attributes.normal.array;
  }

  step(n) { while (this.steps.length <= n) this.more(); return this.steps[n]; }
  /** A little of the next step, for whoever has only a moment. */
  more() { (this.growth ??= this.#grow()).next(); }

  *#grow() {
    for (;;) {
      const { dirs, index, position, normal } = this;
      const parent = Array.from(position), parentNormal = Array.from(normal), nextDirs = [...dirs], next = [], middles = new Map();
      const middle = (a, b) => {
        const key = Math.min(a, b) * 65536 + Math.max(a, b);
        let id = middles.get(key);
        if (id === undefined) {
          middles.set(key, id = nextDirs.length / 3);
          nextDirs.push(...unit(mean(dirs, a, b))); parent.push(...mean(position, a, b)); parentNormal.push(...unit(mean(normal, a, b)));
        }
        return id;
      };
      for (let i = 0; i < index.length; i += 3) {
        const a = index[i], b = index[i + 1], c = index[i + 2], d = middle(a, b), e = middle(b, c), f = middle(c, a);
        next.push(a, d, f, d, b, e, f, e, c, d, e, f);
        if (i % 3072 === 0) yield;
      }
      yield;
      this.dirs = nextDirs; this.index = next;
      yield* this.#place();
      const g = new THREE.InstancedBufferGeometry();
      g.setIndex(next);
      g.setAttribute('position', new THREE.BufferAttribute(this.position, 3)); g.setAttribute('normal', new THREE.BufferAttribute(this.normal, 3));
      // The coarsest has nothing before it: a ball of a few pixels turns straight into it.
      const first = this.steps.length === 0;
      g.setAttribute('parent', new THREE.BufferAttribute(first ? this.position : new Float32Array(parent), 3));
      g.setAttribute('parentNormal', new THREE.BufferAttribute(first ? this.normal : new Float32Array(parentNormal), 3));
      this.steps.push(g);
      yield;
    }
  }
}
