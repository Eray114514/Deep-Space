// Only spill layouts that exceed maxVertexBuffers. Copy the native field
// bytes unchanged so half floats, normalized and integer fetch retain their
// hardware semantics. Constants and different instance rates stay separate.
export function packVertexSlots(buffers, sources, maxSlots) {
  const packed = [];
  for (const stepMode of ['vertex', 'instance']) {
    if (buffers.length <= maxSlots) break;
    const slots = buffers.map((buffer, i) => ({ buffer, source: sources[i], slot: i }))
      .filter(({ buffer, source }) => source && buffer.arrayStride > 0 && buffer.stepMode === stepMode);
    if (slots.length < 2) continue;
    const fields = [];
    const attributes = [];
    let stride = 0;
    for (const { buffer, source } of slots) {
      for (const attribute of buffer.attributes) {
        const [, bits, lanes] = attribute.format.match(/(8|16|32)(?:x([234]))?$/);
        const length = Number(bits) / 8 * Number(lanes || 1);
        const align = Math.min(4, length);
        stride = Math.ceil(stride / align) * align;
        fields.push({ source, stride: buffer.arrayStride, offset: attribute.offset, length, dest: stride });
        attributes.push({ ...attribute, offset: stride });
        stride += length;
      }
    }
    stride = Math.ceil(stride / 4) * 4;
    const count = Math.min(...slots.map(({ source }) => source.count));
    const target = { array: new Uint8Array(count * stride), count, version: 0 };
    const versions = [];
    const update = () => {
      if (slots.every(({ source }, i) => versions[i] === source.version)) return;
      for (const field of fields) {
        const array = field.source.array;
        // Tree positions, UVs and vertex colours are all word-aligned.
        // Move integer words (also preserving float NaN payloads) instead
        // of running a byte loop for every leaf vertex in each pass.
        if (!((array.byteOffset | field.stride | field.offset | field.length | field.dest) & 3)) {
          const src = new Uint32Array(array.buffer, array.byteOffset, array.byteLength >>> 2);
          const dst = new Uint32Array(target.array.buffer);
          const step = field.stride >>> 2, next = stride >>> 2, width = field.length >>> 2;
          let a = field.offset >>> 2, b = field.dest >>> 2;
          for (let vertex = 0; vertex < count; vertex++, a += step, b += next) {
            for (let j = 0; j < width; j++) dst[b+j] = src[a+j];
          }
          continue;
        }
        const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        for (let vertex = 0; vertex < count; vertex++) {
          const start = vertex * field.stride + field.offset;
          const dest = vertex * stride + field.dest;
          for (let i = 0; i < field.length; i++) target.array[dest + i] = bytes[start + i];
        }
      }
      slots.forEach(({ source }, i) => { versions[i] = source.version; });
      target.version++;
    };
    for (const { slot } of slots.slice().reverse()) {
      buffers.splice(slot, 1);
      sources.splice(slot, 1);
    }
    buffers.push({ stepMode, arrayStride: stride, attributes });
    sources.push(target);
    packed.push(update);
  }
  return packed;
}
