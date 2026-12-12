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

export function sampleGrid(field, { face, u0, v0, u1, v1, cells, frequency, depth }) {
  const project = cubeFaces[face];
  const dir = { x: 0, y: 0, z: 0, set(x, y, z) {
    const inv = 1 / Math.sqrt(x * x + y * y + z * z);
    this.x = x * inv;
    this.y = y * inv;
    this.z = z * inv;
  } };
  const heights = new Float64Array((cells + 1) ** 2);
  const lowland = field.lowlandAmp && !depth ? new Float32Array(heights.length) : null;
  const material = lowland ? { lowland: 0 } : null;
  const extra = field.pal && !depth ? new Float32Array(heights.length * 4) : null;
  const mask = { set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; } };
  let index = 0;
  for (let j = 0; j <= cells; j++) {
    const v = v0 + (v1 - v0) * (j / cells);
    for (let i = 0; i <= cells; i++) {
      project(u0 + (u1 - u0) * (i / cells), v, dir);
      const height = field.height(dir, frequency, material);
      if (lowland) lowland[index] = material.lowland;
      if (extra) {
        field.extrasAt(dir, height, frequency, mask);
        const offset = index * 4;
        extra[offset] = mask.x;
        extra[offset + 1] = mask.y;
        extra[offset + 2] = mask.z;
        extra[offset + 3] = mask.w;
      }
      heights[index++] = depth ? field.seaLevel - height : height;
    }
  }
  return { heights, lowland, extra };
}
