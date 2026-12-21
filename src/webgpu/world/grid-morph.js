// A tile's dynamic morph is described by one centre, four edges and
// four corners. Share a static band code for every tile of one topology.
// Code 0 is the interior. Each nibble holds a distance weight (0..4)
// and the side bit (8). Skirts inherit the exact code of the source rim.
const bands = new WeakMap();

export function gridBands({ topology, cells, skirt }) {
  let shared = bands.get(topology);
  if (!shared) {
    const stride = cells + 1;
    const array = new Float32Array(stride * stride + skirt.length);
    const band = i => i < 4 ? 4 - i : i > cells - 4 ? 12 + i - cells : 0;
    for (let j = 0; j <= cells; j++) {
      for (let i = 0; i <= cells; i++) array[j * stride + i] = band(i) + 16 * band(j);
    }
    for (let i = 0; i < skirt.length; i++) array[stride * stride + i] = array[skirt[i]];
    shared = { array, version: 0 };
    bands.set(topology, shared);
  }
  return { array: shared.array, gridTopology: shared, version: 0, itemSize: 1, count: shared.array.length };
}

// Read the authoritative f32 endpoints after edge locking. The same
// object record is snapshotted for motion vectors, including camera cuts.
export function writeGridMorph(out, base, geometry) {
  const grid = geometry.gridMorph;
  out[base+45] = grid ? 1 : 0;
  if (!grid) return;
  const attribute = geometry.attributes.aLodMorph;
  const weights = attribute.pending;
  if (weights) {
    out[base+46] = weights[0];
    out[base+47] = geometry.attributes.aWaterCell?.array[0] ?? 0;
    for (let i = 1; i < 9; i++) out[base+47+i] = weights[i];
    return;
  }
  const a = attribute.array;
  const n = grid.cells, stride = n + 1, last = n * stride, mid = n >> 1;
  out[base+46] = a[mid * stride + mid];
  // The quadtree ocean has a single spacing per tile. Near-water
  // patches have no grid bands and retain their per-vertex spacings.
  out[base+47] = geometry.attributes.aWaterCell?.array[0] ?? 0;
  out[base+48] = a[mid];
  out[base+49] = a[last + mid];
  out[base+50] = a[mid * stride];
  out[base+51] = a[mid * stride + n];
  out[base+52] = a[0];
  out[base+53] = a[n];
  out[base+54] = a[last];
  out[base+55] = a[last + n];
}

export const GRID_MORPH = /* wgsl */`
fn gridMorphValue(value: f32) -> f32 {
  if (object.hasBands < 0.5) { return value; }
  let center = object.morphCenter;
  if (value == 0.0) { return center; }
  let code = u32(value);
  let u = code & 7u;
  let v = (code >> 4u) & 7u;
  let right = (code & 8u) != 0u;
  let top = (code & 128u) != 0u;
  let edgeU = select(object.morphEdges.z, object.morphEdges.w, right);
  let edgeV = select(object.morphEdges.x, object.morphEdges.y, top);
  if (u == 4u && v == 4u) {
    let pair = select(object.morphCorners.xy, object.morphCorners.zw, top);
    return select(pair.x, pair.y, right);
  }
  // Match quadtree edge writes in row then column order. Edge vertices
  // themselves are locked and never participate in the orthogonal blend.
  if (v == 4u) { return edgeV; }
  if (u == 4u) { return edgeU; }
  let row = center + (edgeV - center) * (f32(v) * 0.25);
  if (u == 0u || edgeU == center) { return row; }
  let col = center + (edgeU - center) * (f32(u) * 0.25);
  return select(min(row, col), max(row, col), edgeU > center);
}
`;
