function restore(src, [type, step, scale, size]) {
  const count = size / step, width = type === 5120 ? 1 : type === 5122 || type === 5123 ? 2 : 4;
  const skip = size / width, fields = step / width;
  const bytes = new ArrayBuffer(size);
  const a = new Uint8Array(bytes), b = new Uint16Array(bytes, 0, size >> 1), c = new Int32Array(bytes, 0, size >> 2);
  for (let k = 0; k < fields; k++) {
    let v = 0, j = k;
    const end = count * (k + 1);
    if (width === 4) for (let i = k * count; i < end; i++, j += fields) {
      const z = src[i] | (src[i + skip] << 8) | (src[i + 2 * skip] << 16) | (src[i + 3 * skip] << 24);
      v = (v + ((z >>> 1) ^ -(z & 1))) | 0;
      c[j] = v;
    }
    else if (width === 2) for (let i = k * count; i < end; i++, j += fields) {
      const z = src[i] | (src[i + skip] << 8);
      v = (v + ((z >>> 1) ^ -(z & 1))) | 0;
      b[j] = v;
    }
    else for (let i = k * count; i < end; i++, j += fields) {
      const z = src[i];
      v = (v + ((z >>> 1) ^ -(z & 1))) | 0;
      a[j] = v;
    }
  }
  if (type === 5126 && scale) {
    const data = new Float32Array(bytes), unit = 1 / scale;
    for (let i = 0; i < c.length; i++) {
      const v = c[i];
      data[i] = v === -1 ? -0 : (v + Number(v < 0)) * unit;
    }
  }
  if (width === 2 && fields === 4) for (let i = 0; i < b.length; i += 4) {
    b[i] += b[i + 1];
    b[i + 2] += b[i + 1];
  }
  return bytes;
}

// The gzip trailer protects all views and their layout. Validate every
// range before allocating a view or passing the document to GLTFLoader.
export async function readColumns(packet) {
  const stream = new Blob([packet]).stream().pipeThrough(new DecompressionStream('gzip'));
  const bytes = await new Response(stream).arrayBuffer();
  const length = new DataView(bytes).getUint32(0, true);
  const { doc, fields } = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, length)));
  let offset = length + 4;
  if (fields.length !== doc.bufferViews.length) throw new Error('Station mesh view count');
  const views = fields.map((field, i) => {
    const [type, stride, scale, size] = field;
    if (size !== doc.bufferViews[i].byteLength || !Number.isSafeInteger(size) || size <= 0 ||
        !Number.isSafeInteger(stride) || stride <= 0 || size % stride || offset + size > bytes.byteLength ||
        ![5120, 5122, 5123, 5125, 5126].includes(type) || !Number.isSafeInteger(scale)) {
      throw new Error('Invalid station mesh view');
    }
    const result = restore(new Uint8Array(bytes, offset, size), field);
    offset += size;
    return result;
  });
  if (offset !== bytes.byteLength) throw new Error('Station mesh length');
  return { doc, views };
}
