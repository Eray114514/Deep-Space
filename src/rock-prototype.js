// Independent silhouettes for the period when the optional scan library
// is unreachable. The four meshes and contact map share one physical frame.
import * as THREE from 'three';
import { makeRng } from './rng.js';
import { TerrainSimplex } from './terrain-noise.js';
import { ROCKS } from './rock-catalog.js';

const sizes = {
  stone: [1.12, .78, .92], boulder: [3.7, 2.46, 3.13], ledge: [6.8, 1.65, 4.3],
  cliff: [19, 13, 9.7], outcrop: [9, 6, 6.4], scatter: [1.3, .15, .95], snow: [3.4, 2.1, 3],
};
const registry = new Map(ROCKS.map(({ id, role }) => [id, role]));
export function localRock(id) {
  const role = registry.get(id);
  if (!sizes[role]) return null; // decaying logs, twigs etc. are separate scans
  const rand = makeRng('block-size:' + id);
  return { role, size: sizes[role].map(v => v * (.81 + .38 * rand())),
    mean: role === 'snow' ? [.57, .6, .64] : [.203, .185, .16] };
}

// Rasterize the actual upper surface. A bounding cylinder makes the pilot
// float near corners, especially on undercut ledges and asymmetric blocks.
function contact(mesh, [w, , d]) {
  const cell = Math.max(w, d) / 48, x0 = -.5*w, z0 = -.5*d;
  const nx = Math.ceil(w/cell), nz = Math.ceil(d/cell);
  const top = new Int16Array(nx*nz).fill(-32768);
  const idx = mesh.index.array, pos = mesh.getAttribute('position');
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t+1], c = idx[t+2];
    const x = (pos.getX(a)-x0)/cell, z = (pos.getZ(a)-z0)/cell;
    const u = (pos.getX(b)-x0)/cell - x, v = (pos.getZ(b)-z0)/cell - z;
    const s = (pos.getX(c)-x0)/cell - x, r = (pos.getZ(c)-z0)/cell - z;
    const det = u*r - v*s;
    if (Math.abs(det) < 1e-8) continue;
    const right = Math.min(nx, Math.ceil(x + Math.max(0, u, s)));
    const back = Math.min(nz, Math.ceil(z + Math.max(0, v, r)));
    for (let j = Math.max(0, Math.floor(z + Math.min(0, v, r))); j < back; j++) {
      for (let i = Math.max(0, Math.floor(x + Math.min(0, u, s))); i < right; i++) {
        const f = ((i+.5-x)*r - (j+.5-z)*s)/det;
        const g = ((j+.5-z)*u - (i+.5-x)*v)/det;
        if (f < 0 || g < 0 || f+g > 1) continue;
        const h = (1-f-g)*pos.getY(a) + f*pos.getY(b) + g*pos.getY(c);
        top[j*nx+i] = Math.max(top[j*nx+i], Math.round(100*h));
      }
    }
  }
  return { nx, nz, top, cell, x0, z0 };
}

export function buildPrototype(asset, bedded) {
  const size = asset.about.size, [w, h, d] = size;
  const rng = makeRng('jointed-rock:1:' + asset.id);
  const noise = new TerrainSimplex(rng);
  const lean = .26 * (rng() - .5), dip = .27 * (rng() - .5), phase = rng()*6.28;
  // Sample a continuous, bevelled solid at nested resolutions. Layered
  // sediment breaks along beds, columnar rock along vertical joint planes.
  const power = bedded ? 4.2 : 3.3;
  const geometries = [24, 16, 10, 6].map(n => {
    const mesh = new THREE.SphereGeometry(1, n, Math.max(4, n * .5));
    const pos = mesh.getAttribute('position'), colors = new Float32Array(pos.count*3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const bevel = (Math.abs(x)**power + Math.abs(y)**power + Math.abs(z)**power)**(-1/power);
      const bed = bedded ? y + dip*x : .76*x + .45*z - dip*y;
      const grain = noise.noise(4*x, 5*y, 4*z);
      const plane = Math.sin(14*bed + phase + .6*grain);
      const fracture = noise.noise(x + .37*z, y*.86, z + .18*y);
      const k = bevel * (1 + fracture*.16 + grain*.039 - .07 * Math.max(plane, 0)**3);
      pos.setXYZ(i, k*x + lean*y, k*y - .19*x + .09*z, k*z + .11*y);
      const light = .95 + .14*grain + .07*fracture - .13*plane + .1*y;
      colors.set([light, light*.99, light*(bedded ? .92 : 1.01)], i*3);
    }
    mesh.computeBoundingBox();
    const box = mesh.boundingBox, span = box.getSize(new THREE.Vector3());
    mesh.translate(-.5*(box.max.x+box.min.x), -box.min.y, -.5*(box.min.z+box.max.z));
    mesh.scale(w/span.x, h/span.y, d/span.z);
    mesh.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    mesh.computeVertexNormals();
    // The generator duplicates the seam and the poles for UVs.
    const normal = mesh.getAttribute('normal'), sum = new THREE.Vector3();
    const last = pos.count - n - 1;
    for (let i = 0; i <= last; i += n+1) {
      const step = i === 0 || i === last ? 1 : n;
      sum.set(0, 0, 0);
      for (let j = i; j <= i+n; j += step) {
        sum.x += normal.getX(j); sum.y += normal.getY(j); sum.z += normal.getZ(j);
      }
      sum.normalize();
      for (let j = i; j <= i+n; j += step) normal.setXYZ(j, sum.x, sum.y, sum.z);
    }
    return mesh;
  });
  const material = new THREE.MeshStandardMaterial({ color: asset.mean, roughness: .88, vertexColors: true });
  return { about: { size, grid: contact(geometries[0], size) }, geometries, material,
    dryColor: material.color.clone(), dryRoughness: material.roughness };
}
