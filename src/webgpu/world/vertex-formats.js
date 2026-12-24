// A port describes the shader input. Storage type, normalization, offsets and
// instance rate come from the geometry, independently of the shader declaration.
const STORAGE = new Map([
  [Float32Array, 'float'], [Int8Array, 'sint'], [Uint8Array, 'uint'],
  [Uint8ClampedArray, 'uint'], [Int16Array, 'sint'], [Uint16Array, 'uint'],
  [Int32Array, 'sint'], [Uint32Array, 'uint'],
]);
if (typeof Float16Array !== 'undefined') STORAGE.set(Float16Array, 'float');

export function shaderInput(declaration = '') {
  // Accept the legacy GPUVertexFormat spellings as well as WGSL numeric types.
  const type = /^(sint|i32$)|^vec[234](?:i|<i32>)$/.test(declaration) ? 'sint'
    : /^(uint|u32$)|^vec[234](?:u|<u32>)$/.test(declaration) ? 'uint' : 'float';
  const width = Number(declaration.match(/(?:vec|x)([234])/)?.[1]) || (/^[fiu]32$/.test(declaration) ? 1 : 0);
  return { type, width };
}

export function vertexField(attribute, input, maxStride) {
  const interleaved = attribute.isInterleavedBufferAttribute;
  const source = interleaved ? attribute.data : attribute;
  // Only the component type is needed for an aligned grid field.
  const array = source.surfaceColumns ?? source.array;
  const storage = STORAGE.get(array.constructor);
  const bytes = array.BYTES_PER_ELEMENT;
  const bits = bytes * 8;
  const size = attribute.itemSize;
  if (!storage || size < 1 || size > 4) throw new TypeError('Unsupported world vertex attribute storage or itemSize');
  const stride = interleaved ? source.stride : size;
  const offset = interleaved ? attribute.offset : 0;
  const repeat = source.meshPerAttribute ?? 1;
  const stepMode = source.isInstancedBufferAttribute || source.isInstancedInterleavedBuffer ? 'instance' : 'vertex';
  const normalized = storage !== 'float' && attribute.normalized;
  const integer = input.type !== 'float';
  if (integer && (normalized || storage !== input.type)) {
    throw new TypeError('Integer WGSL input requires matching non-normalized integer vertex storage');
  }
  const toFloat = !integer && storage !== 'float' && (!normalized || bits === 32);
  const base = toFloat ? 'float32' : (normalized ? storage[0] + 'norm' : storage) + bits;
  // Three components can fetch an existing fourth padding lane only when the
  // shader discards it. A vec4 shader must see WebGL's implicit one instead.
  const lanes = !toFloat && bits < 32 && size === 3 ? 4 : size;
  const format = lanes === 1 ? base : base + 'x' + lanes;
  const fieldBytes = lanes * (toFloat ? 4 : bytes);
  const count = source.count * repeat;
  if (!toFloat && repeat === 1 && stride * bytes <= maxStride && stride * bytes % 4 === 0
    && offset * bytes % Math.min(fieldBytes, 4) === 0 && offset + lanes <= stride
    && (lanes === size || (input.width && input.width <= size))) {
    return { source, arrayStride: stride * bytes, offset: offset * bytes, format, stepMode, count };
  }

  const ArrayType = toFloat ? Float32Array : array.constructor;
  const arrayStride = Math.ceil(fieldBytes / 4) * 4;
  const outStride = arrayStride / ArrayType.BYTES_PER_ELEMENT;
  const target = { array: new ArrayType(count * outStride), count, version: 0 };
  const max = storage === 'sint' ? 2 ** (bits - 1) - 1 : 2 ** bits - 1;
  // r188 exposes numeric Float16Array (or Float32Array fallback), not raw bits.
  const one = normalized ? max : 1;
  let version = -1;
  const update = () => {
    if (version === source.version) return;
    for (let i = 0; i < count; i++) {
      const start = Math.floor(i / repeat) * stride + offset;
      for (let c = 0; c < size; c++) {
        const value = source.array[start + c];
        target.array[i * outStride + c] = toFloat && normalized ? Math.max(-1, value / max) : value;
      }
      if (lanes > size) target.array[i * outStride + 3] = one;
    }
    version = source.version;
    target.version++;
  };
  return { source: target, arrayStride, offset: 0, format, stepMode, count, update };
}
