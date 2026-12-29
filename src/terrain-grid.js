// Shared by the main builder and module workers. Keep the arithmetic order
// of Vector3.normalize so every sample agrees with the collision field.
export const cubeFaces = [
  (u, v, out) => out.set(1, v, -u),
  (u, v, out) => out.set(-1, v, u),
  (u, v, out) => out.set(u, 1, -v),
  (u, v, out) => out.set(u, -1, v),
  (u, v, out) => out.set(u, v, 1),
  (u, v, out) => out.set(-u, v, -1),
];

// Intrinsic (face-independent) central differences. Use the same normalized
// directions and arithmetic order in a worker and on the synchronous path.
const sampleDir = { x: 0, y: 0, z: 0 };
const tangent = new Float64Array(6);
function difference(p, cutoff, x, y, z, dx, dy, dz, offset) {
  for (let sign = 1; sign >= -1; sign -= 2) {
    const a = x + sign * dx, b = y + sign * dy, c = z + sign * dz;
    const inv = 1 / Math.sqrt(a * a + b * b + c * c);
    sampleDir.x = a * inv;
    sampleDir.y = b * inv;
    sampleDir.z = c * inv;
    const radius = sign * (p.R + p.height(sampleDir, cutoff));
    tangent[offset] = (sign > 0 ? 0 : tangent[offset]) + sampleDir.x * radius;
    tangent[offset + 1] = (sign > 0 ? 0 : tangent[offset + 1]) + sampleDir.y * radius;
    tangent[offset + 2] = (sign > 0 ? 0 : tangent[offset + 2]) + sampleDir.z * radius;
  }
}

export function sampleNormal(p, { x, y, z }, cutoff, eps, out) {
  let a = -z, b = 0, c = x;
  if (Math.abs(y) >= 0.95) {
    const proj = x / (x * x + y * y + z * z);
    a = 1 - x * proj; b = -y * proj; c = -z * proj;
  }
  const inv = 1 / Math.sqrt(a * a + b * b + c * c);
  a *= inv; b *= inv; c *= inv;
  difference(p, cutoff, x, y, z, a * eps, b * eps, c * eps, 0);
  difference(p, cutoff, x, y, z, (y*c-z*b) * eps, (z*a-x*c) * eps, (x*b-y*a) * eps, 3);
  const t = tangent;
  const nx = t[1]*t[5] - t[2]*t[4], ny = t[2]*t[3] - t[0]*t[5], nz = t[0]*t[4] - t[1]*t[3];
  const r = (nx*x + ny*y + nz*z < 0 ? -1 : 1) / (Math.sqrt(nx*nx + ny*ny + nz*nz) || 1);
  out.x = nx * r; out.y = ny * r; out.z = nz * r;
}

// Two complete rows followed by the two columns without duplicate corners.
// How far the two diagonals of a cell `size` metres wide may disagree about its
// middle before the ground itself is asked which of them the ridge follows. The
// widest cells would follow neither. The finest need it as much as any: a cliff
// that crosses them slantwise is else a row of teeth, one to a cell.
export const foldGap = (size) => (size >= 1 && size <= 360 ? size * .075 : 0);

export function rimOffset(i, j, n) {
  return 3 * (j === 0 ? i : j === n ? n + 1 + i : (i === 0 ? 2*n + 1 : 3*n) + j);
}

export function sampleGrid(field, { face, u0, v0, u1, v1, cells, frequency, depth, level, vertices, edges }) {
  const project = cubeFaces[face];
  const dir = { x: 0, y: 0, z: 0, set(x, y, z) {
    const inv = 1 / Math.sqrt(x * x + y * y + z * z);
    this.x = x * inv;
    this.y = y * inv;
    this.z = z * inv;
  } };
  // Dyadic sea grids share every even/even sample with the parent.
  // Its packed quadrant begins exactly at the child's first vertex.
  const parent = depth && vertices?.water && vertices.shared && vertices.parent.cells === cells && cells >= 2
    && !(cells & (cells - 1)) ? vertices.parent : null;
  const heights = new Float64Array((cells + 1) ** 2);
  const lowland = field.lowlandAmp && !depth ? new Float32Array(heights.length) : null;
  const material = lowland || (!depth && field.type === 'barren')
    ? { lowland: 0, ejecta: 0, floor: 0 } : null;
  const extra = field.pal && !depth ? new Float32Array(heights.length * 4) : null;
  const mask = { set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; } };
  const rim = !depth && (field.pal || field.hAmp > 2) && level != null ? new Float64Array(cells * 12) : null;
  const eps = (Math.PI / 2) / (cells * (1 << level));
  const normal = { x: 0, y: 0, z: 0 };
  let index = 0;
  for (let j = 0; j <= cells; j++) {
    const v = v0 + (v1 - v0) * (j / cells);
    for (let i = 0; i <= cells; i++) {
      if (parent && !((i | j) & 1)) {
        heights[index++] = parent.packed[((j >> 1) * parent.width + (i >> 1)) * parent.stride + 6];
        continue;
      }
      if (edges && (!i || !j || i === cells || j === cells)) {
        const row = j === 0 ? edges[0] : j === cells ? edges[1] : null;
        const edge = row || (i === 0 ? edges[2] : i === cells ? edges[3] : null);
        if (edge) {
          // Bathymetry uses a fixed full-frequency field. The odd
          // shoreline samples are absent from the parent, but a sibling
          // has already evaluated them at precisely these directions.
          if (depth) { heights[index++] = edge[row ? i : j]; continue; }
          const base = (row ? i : j)*9;
          heights[index] = edge[base];
          if (lowland) lowland[index] = edge[base+1];
          if (extra) for (let c = 0; c < 4; c++) extra[index*4+c] = edge[base+2+c];
          const r = rimOffset(i,j,cells);
          for (let c = 0; c < 3; c++) rim[r+c] = edge[base+6+c];
          index++;
          continue;
        }
      }
      project(u0 + (u1 - u0) * (i / cells), v, dir);
      const height = depth && field.bedHeight ? field.bedHeight(dir, frequency) : field.height(dir, frequency, material);
      if (lowland) lowland[index] = material.lowland;
      if (extra) {
        field.extrasAt(dir, height, frequency, mask, material);
        const offset = index * 4;
        extra[offset] = mask.x;
        extra[offset + 1] = mask.y;
        extra[offset + 2] = mask.z;
        extra[offset + 3] = mask.w;
      }
      if (rim && (!i || !j || i === cells || j === cells)) {
        sampleNormal(field, dir, frequency, eps, normal);
        const k = rimOffset(i, j, cells);
        rim[k] = normal.x; rim[k + 1] = normal.y; rim[k + 2] = normal.z;
      }
      heights[index++] = depth ? field.seaLevel - height : height;
    }
  }
  return { heights, lowland, extra, rim };
}
