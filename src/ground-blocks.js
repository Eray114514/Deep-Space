// Each 64-cell tile is drawn as up to sixteen 16-cell squares. Order
// their triangles in eight-cell strips to keep shared vertices resident.
// A different diagonal changes just its own two triangles.
export const BLOCK_WORDS = 15;
export const BLOCK_INDICES = 16 * 16 * 6;
const cells = 64, width = cells + 1;
const walk = new Uint16Array(cells * cells);
for (let block = 0, at = 0; block < 16; block++) {
  for (let k = 0; k < 4; k++) {
    const x = (block & 3) * 16 + (k & 1) * 8;
    const y = (block >> 2) * 16 + (k >> 1) * 8;
    for (let j = y; j < y + 8; j++) for (let i = x; i < x + 8; i++) walk[at++] = j * cells + i;
  }
}

export function groundOrder(indices) {
  const out = indices.slice();
  for (let i = 0; i < walk.length; i++) {
    const from = walk[i] * 6;
    for (let k = 0; k < 6; k++) out[i * 6 + k] = indices[from + k];
  }
  return out;
}

// Support bounds for the entire morph interval and front-facing tests
// for the fine endpoint. Build alongside the vertices on the terrain worker.
export function groundBlocks(points, deltas, surface, diagonals, center) {
  const blocks = new Float32Array(16 * BLOCK_WORDS);
  const inverse = 1 / Math.sqrt(center.x**2 + center.y**2 + center.z**2);
  const ux = center.x * inverse, uy = center.y * inverse, uz = center.z * inverse;
  for (let block = 0; block < 16; block++) {
    const x = (block & 3) * 16, y = (block >> 2) * 16;
    const from = y * width + x, mid = (from + 8 * width + 8) * 3;
    const cx = points[mid], cy = points[mid + 1], cz = points[mid + 2];
    let lo = Infinity, hi = -Infinity, outer = 0, inner = Infinity, shift = 0, wood = 0;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, bias = -Infinity;
    for (let j = y; j <= y + 16; j++) for (let i = x; i <= x + 16; i++) {
      const index = j * width + i, a = index * 3;
      const ax = points[a] - cx, ay = points[a + 1] - cy, az = points[a + 2] - cz;
      const h = ax * ux + ay * uy + az * uz;
      const k = index * 6 + 3;
      const dx = deltas[k], dy = deltas[k + 1], dz = deltas[k + 2];
      const dh = dx * ux + dy * uy + dz * uz;
      const dt = dx * dx + dy * dy + dz * dz - dh * dh;
      const b = index * 19;
      wood = Math.max(wood, surface[b + 8], surface[b + 8] + surface[b + 18]);
      lo = Math.min(lo, h, h + dh);
      hi = Math.max(hi, h, h + dh);
      outer = Math.max(outer, ax * ax + ay * ay + az * az - h * h);
      shift = Math.max(shift, dt);
      if (j === y + 16 || i === x + 16) continue;
      const alternate = diagonals?.[j * cells + i];
      // Bound the normals and signed offsets of the actual triangle
      // planes, not the smoothed shading normals.
      for (let t = 0; t < 2; t++) {
        const p = t ? (alternate ? a : a + 3) : a;
        const q = t ? a + 3 * (width + 1) : a + 3;
        const r = a + 3 * (width + (!t && alternate ? 1 : 0));
        const bx = points[q] - points[p], by = points[q + 1] - points[p + 1], bz = points[q + 2] - points[p + 2];
        const ex = points[r] - points[p], ey = points[r + 1] - points[p + 1], ez = points[r + 2] - points[p + 2];
        const nx = by * ez - bz * ey, ny = bz * ex - bx * ez, nz = bx * ey - by * ex;
        const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz || 1);
        const vx = nx * inv, vy = ny * inv, vz = nz * inv;
        x0 = Math.min(x0, vx); y0 = Math.min(y0, vy); z0 = Math.min(z0, vz);
        x1 = Math.max(x1, vx); y1 = Math.max(y1, vy); z1 = Math.max(z1, vz);
        bias = Math.max(bias, vx * (cx - points[p]) + vy * (cy - points[p + 1]) + vz * (cz - points[p + 2]));
      }
    }
    // A connected patch reaches at least as far to either side as
    // the inscribed circle of its four projected corners.
    const corners = [from, from + 16, from + 16 * width + 16, from + 16 * width];
    for (let i = 0; i < 4; i++) {
      const a = 3 * corners[i], b = 3 * corners[(i + 1) & 3];
      const ax = points[a] - cx, ay = points[a + 1] - cy, az = points[a + 2] - cz;
      const bx = points[b] - points[a], by = points[b + 1] - points[a + 1], bz = points[b + 2] - points[a + 2];
      const cross = (ay * bz - az * by) * ux + (az * bx - ax * bz) * uy + (ax * by - ay * bx) * uz;
      inner = Math.min(inner, cross / Math.sqrt(bx * bx + by * by + bz * bz || 1));
    }
    blocks.set([cx, cy, cz, lo, hi, Math.sqrt(outer) + Math.sqrt(shift), inner - Math.sqrt(shift),
      wood, x0, y0, z0, x1, y1, z1, bias], block * BLOCK_WORDS);
  }
  return blocks;
}
