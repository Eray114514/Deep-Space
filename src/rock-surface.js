// The top of a rock over a point of its own floor, in its own metres.
export function topAt(grid, x, z) {
  const i = Math.floor((x - grid.x0) / grid.cell), j = Math.floor((z - grid.z0) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.nz) return -Infinity;
  const top = grid.top[j * grid.nx + i];
  return top === -32768 ? -Infinity : top / 100;
}
