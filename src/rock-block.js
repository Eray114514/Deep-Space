// Worker and synchronous fallback share both the generated mesh and the
// walkable surface. Nothing here needs a WebGL / GPU context.
import { buildRockShapes } from './rock-shapes.js';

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

export function generateBlock(asset, bedded) {
  const size = asset.about.size;
  const geometries = buildRockShapes(asset, bedded);
  return { geometries, about: { size, grid: contact(geometries[0], size) } };
}
