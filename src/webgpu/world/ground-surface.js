// The streamed grid is also a CPU sampling surface. Narrow the material
// fields only during GPU upload. Heights, parent displacement, slope and
// both woodland weights still take exactly the same f32 path to clip space.
//
// Two half4s: material.xyz and extra.z, then their parent deltas.
// Another half4: extra.xy and its delta. The seven full floats are
// height and delta, wood and delta, and the change in the normal.
const formats = [
  [3,  0, 'float16x4'], [8,  8, 'float16x4'], [9, 16, 'float16x4'],
  [4, 24, 'float32x2'], [5, 32, 'float32x2'], [7, 40, 'float32x3'],
];
const slots = [0, 1, 2, ~6, ~7, 8, 9, 3, ~8, ~10, ~11, ~12, 4, 5, 6, 10, 11, 7, ~9];

export function packGroundLayout(geometry, sources, buffers, streams) {
  const source = geometry.attributes.aMat?.data;
  if (typeof Float16Array === 'undefined' || !source || source.stride !== slots.length) return false;
  const slot = sources.indexOf(source);
  if (slot < 0 || !formats.every(([location]) => buffers[slot].attributes.some(a => a.shaderLocation === location))) return false;
  const packed = streams.groundSurface(geometry, source);
  sources[slot] = packed;
  buffers[slot] = { arrayStride: 52, stepMode: 'vertex',
    attributes: formats.map(([shaderLocation, offset, format]) => ({ shaderLocation, offset, format })) };
  return true;
}

export function packGroundSurface(source, scratch) {
  const { count, surfaceColumns, constantMask, starts } = source;
  const { full, half } = scratch;
  const data = surfaceColumns || source.array;
  for (let c = 0; c < slots.length; c++) {
    let k = surfaceColumns ? starts[c] : c;
    const step = surfaceColumns ? (constantMask & (1 << c) ? 0 : 1) : slots.length;
    const at = slots[c];
    if (at >= 0) {
      for (let j = at; j < count * 26; j += 26, k += step) half[j] = data[k];
    } else {
      for (let j = ~at; j < count * 13; j += 13, k += step) full[j] = data[k];
    }
  }
  return full;
}
