// Pure, transferable index/attribute decoder. The base is already in
// ascending source order. Missing vertices are inserted exactly once,
// including duplicates at UV seams and discontinuous hard normals.
const types = { Float32Array, Uint32Array, Uint16Array, Int16Array, Uint8Array, Int8Array };

export function decodeGeometryPage(bytes, layout, decoder, base = null) {
  const values = {};
  let offset = 0;
  for (const { name, type, size, count, length, normalized } of layout) {
    const Type = types[type];
    if (!Type || !Number.isInteger(count) || count < 1 || count > 8000000 ||
        !Number.isInteger(size) || size < 1 || size > 4 || !(length > 0) || offset + length > bytes.byteLength) {
      throw new Error('Invalid geometry page layout');
    }
    const width = size * Type.BYTES_PER_ELEMENT, stride = (width + 3) & ~3;
    const input = new Uint8Array(bytes, offset, length);
    const raw = new Uint8Array(count * (name === 'index' ? width : stride));
    if (name === 'index') decoder.decodeIndexSequence(raw, count, width, input);
    else decoder.decodeVertexBuffer(raw, count, stride, input);
    // Keep quantized VEC3 padded to a GPU-ready four-byte stride.
    const step = name === 'index' ? size : stride / Type.BYTES_PER_ELEMENT;
    values[name] = { array: new Type(raw.buffer), size, step, normalized };
    offset += length;
  }
  if (offset !== bytes.byteLength) throw new Error('Unexpected page size');
  const missing = values.missing?.array;
  if (missing) {
    delete values.missing;
    for (const [name, field] of Object.entries(values)) {
      if (name === 'index') continue;
      const coarse = base?.[name], { array, step: size } = field;
      if (!(coarse instanceof array.constructor) || array.length !== missing.length * size ||
          coarse.length % size) throw new Error('Mismatched root attribute ' + name);
      const full = new array.constructor(coarse.length + array.length);
      let cursor = 0, source = 0;
      for (let i = 0; i < missing.length; i++) {
        const at = missing[i] * size;
        if (at < cursor || at >= full.length) throw new Error('Bad vertex remap');
        while (cursor < at) full[cursor++] = coarse[source++];
        for (let j = 0; j < size; j++) full[cursor++] = array[i*size+j];
      }
      full.set(coarse.subarray(source), cursor);
      field.array = full;
    }
  }
  const count = values.position.array.length / 3;
  for (const [name, { array, step: size }] of Object.entries(values)) {
    if (name !== 'index' && array.length !== size*count) throw new Error('Bad vertex count');
  }
  const index = values.index.array;
  if (index.length % 3 || !index.length) throw new Error('Bad triangle count');
  for (let i = 0; i < index.length; i++) if (index[i] >= count) throw new Error('Bad vertex');
  return values;
}
