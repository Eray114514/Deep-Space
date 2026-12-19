import * as THREE from 'three';
import { Simplex } from './noise.js';
import { makeRng } from './rng.js';

// Two eroded radial profiles per population. Interpolating the profiles
// before stretching/rotating the hull gives every chip a different shape.
function profile(seed) {
  const noise = new Simplex(makeRng(seed));
  return (x, y, z) => {
    const mass = noise.noise(x * 1.04, y * 1.04, z * 1.04);
    const seam = noise.noise(x * 2.6, y * 2.6, z * 2.6);
    const pit = noise.noise(x * 6.8, y * 6.8, z * 6.8);
    const grit = noise.noise(x * 14, y * 14, z * 14);
    return 0.91 + 0.24 * mass - 0.098 * Math.abs(seam) + 0.034 * pit + 0.011 * grit;
  };
}

function midpoint(values, a, b) {
  for (let k = 0; k < 3; k++) values.push((values[a * 3 + k] + values[b * 3 + k]) * 0.5);
}

// Preserve barycentric positions on the original triangles. At handoff
// the fine mesh exactly covers the coarse one, then grows relief gradually.
export function refineHull(base, passes, seed) {
  const parent = Array.from(base.attributes.position.array);
  const parentB = Array.from(base.attributes.alternate.array);
  let faces = base.index.array;
  for (let i = 0; i < passes; i++) {
    const edges = new Map(), next = [];
    const split = (a, b) => {
      const key = Math.min(a, b) * 65536 + Math.max(a, b);
      let id = edges.get(key);
      if (id !== undefined) return id;
      id = parent.length / 3;
      edges.set(key, id);
      midpoint(parent, a, b);
      midpoint(parentB, a, b);
      return id;
    };
    for (let j = 0; j < faces.length; j += 3) {
      const a = faces[j], b = faces[j + 1], c = faces[j + 2];
      const d = split(a, b), e = split(b, c), f = split(c, a);
      next.push(a, d, f, d, b, e, f, e, c, d, e, f);
    }
    faces = next;
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setIndex(faces);
  geo.setAttribute('parentA', new THREE.Float32BufferAttribute(parent, 3));
  geo.setAttribute('parentB', new THREE.Float32BufferAttribute(parentB, 3));
  shapeHull(geo, parent, seed);
  return geo;
}

export function shapeHull(geo, directions, seed) {
  for (const [pos, normal] of [['alternate', 'normalB'], ['position', 'normal']]) {
    const radius = profile(seed + ':' + pos);
    const vertices = new Float32Array(directions.length);
    for (let i = 0; i < directions.length; i += 3) {
      const x = directions[i], y = directions[i + 1], z = directions[i + 2];
      const inv = 1 / Math.sqrt(x * x + y * y + z * z);
      const r = radius(x * inv, y * inv, z * inv) * inv;
      vertices[i] = x * r;
      vertices[i + 1] = y * r;
      vertices[i + 2] = z * r;
    }
    const attr = new THREE.BufferAttribute(vertices, 3);
    geo.setAttribute('position', attr);
    geo.computeVertexNormals();
    if (normal !== 'normal') {
      geo.setAttribute(pos, attr);
      geo.setAttribute(normal, geo.attributes.normal);
      geo.deleteAttribute('normal');
    }
  }
}

export const CLOSE_RATIO = 34;

// Only cache potential close-ups, with a guard band so the GPU can select
// exactly the same distance cut in both draws between cache updates.
export class CloseChips {
  constructor(base, geometry, margin) {
    this.base = base;
    this.geometry = geometry;
    this.margin = margin;
    this.eye = new THREE.Vector3(Infinity, 0, 0);
    this.indices = [];
    geometry.instanceCount = 0;
    this.reserve(128);
  }

  reserve(count) {
    for (const name of ['cell', 'spin']) {
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
      this.geometry.setAttribute(name, attr.setUsage(THREE.DynamicDrawUsage));
    }
  }

  update(eye, extent) {
    const { base, geometry, margin, indices } = this;
    if (eye.distanceToSquared(this.eye) < margin * margin) return;
    this.eye.copy(eye);
    const cells = base.attributes.cell.array;
    const period = 2 * extent, x = eye.x % period, z = eye.z % period;
    indices.length = 0;
    for (let i = 0; i < cells.length; i += 4) {
      const reach = cells[i + 3] * CLOSE_RATIO + margin + 0.1;
      const dy = cells[i + 1] - eye.y;
      if (Math.abs(dy) > reach) continue;
      let dx = cells[i] * period - x, dz = cells[i + 2] * period - z;
      dx -= period * Math.round(dx / period);
      dz -= period * Math.round(dz / period);
      if (dx * dx + dy * dy + dz * dz <= reach * reach) indices.push(i);
    }
    if (indices.length > geometry.attributes.cell.count) this.reserve(indices.length * 2);
    geometry.instanceCount = indices.length;
    for (const name of ['cell', 'spin']) {
      const attr = geometry.attributes[name], src = base.attributes[name].array;
      for (let j = 0; j < indices.length; j++) {
        const i = indices[j];
        for (let k = 0; k < 4; k++) attr.array[j * 4 + k] = src[i + k];
      }
      attr.needsUpdate = true;
    }
  }
}
