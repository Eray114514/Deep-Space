// WebGL has an attribute limit, WebGPU also limits the number of distinct
// vertex buffers. The near-water patch, for example, has ten plain attributes.
// Only spill layouts that exceed the device limit. Keep the step rates and
// the constant default-attribute slot separate.
export function packVertexSlots(buffers, sources, maxSlots) {
  const packed = [];
  for (const stepMode of ['vertex', 'instance']) {
    if (buffers.length <= maxSlots) break;
    const slots = buffers.map((buffer, i) => ({ buffer, source: sources[i], slot: i }))
      .filter(({ buffer, source }) => source && buffer.stepMode === stepMode);
    if (slots.length < 2) continue;
    const components = [];
    const attributes = [];
    let stride = 0;
    for (const { buffer, source } of slots) {
      for (const attribute of buffer.attributes) {
        const count = attribute.format === 'float32' ? 1 : Number(attribute.format.slice(-1));
        components.push({ source, stride: buffer.arrayStride / 4, offset: attribute.offset / 4, count });
        attributes.push({ ...attribute, offset: stride * 4 });
        stride += count;
      }
    }
    const count = Math.min(...slots.map(({ source }) => source.count));
    const target = { array: new Float32Array(count * stride), version: 0 };
    const versions = [];
    const update = () => {
      if (slots.every(({ source }, i) => versions[i] === source.version)) return;
      let out = 0;
      for (let vertex = 0; vertex < count; vertex++) {
        for (const field of components) {
          const begin = vertex * field.stride + field.offset;
          for (let k = 0; k < field.count; k++) target.array[out++] = field.source.array[begin + k];
        }
      }
      slots.forEach(({ source }, i) => { versions[i] = source.version; });
      target.version++;
    };
    for (const { slot } of slots.reverse()) {
      buffers.splice(slot, 1);
      sources.splice(slot, 1);
    }
    buffers.push({ stepMode, arrayStride: stride * 4, attributes });
    sources.push(target);
    packed.push(update);
  }
  return packed;
}
