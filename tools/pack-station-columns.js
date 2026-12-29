// The port is built from meshes on a power-of-two grid. Delta code each
// coordinate independently, then keep the high (mostly zero) bytes together.
// The browser restores ordinary glTF buffer views in a worker.
import { gzipSync } from 'node:zlib';
import { MeshoptDecoder } from 'meshoptimizer';

const types = { 5120: Int8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

function grid(data) {
  let scale = 1, high = 0;
  for (const x of data) {
    high = Math.max(high, Math.abs(x));
    while (!Number.isInteger(x * scale) && scale < 65536) scale *= 2;
    if (scale === 65536 || high * scale >= 0x7fffffff) return 0;
  }
  return scale;
}

function columns(bytes, type, stride) {
  const T = types[type], width = T.BYTES_PER_ELEMENT, fields = stride / width;
  const count = bytes.length / stride, data = new T(bytes.buffer);
  const scale = T === Float32Array ? grid(data) : 1;
  const bits = T === Float32Array && new Int32Array(bytes.buffer);
  const values = scale ? data : bits;
  const result = new Uint8Array(bytes.length), shift = 32 - width * 8;
  for (let k = 0; k < fields; k++) {
    // The paint's red and blue channels are close to its green.
    const relative = width === 2 && fields === 4 && (k === 0 || k === 2);
    let last = 0;
    for (let i = 0; i < count; i++) {
      const index = i * fields + k;
      let v = values[index];
      if (bits && scale) v = v * scale - Number(bits[index] < 0); // reserve -1 for -0
      if (relative) v -= values[i * fields + 1];
      const d = ((v - last) << shift) >> shift;
      const z = (d << 1) ^ (d >> 31);
      last = v;
      for (let j = 0; j < width; j++) result[(j * fields + k) * count + i] = z >>> (j * 8);
    }
  }
  return { result, format: [type, stride, scale, bytes.length] };
}

export async function packStationColumns(glb) {
  const end = 20 + glb.readUInt32LE(12);
  const doc = JSON.parse(glb.toString('utf8', 20, end));
  const compression = 'EXT_meshopt_compression';
  if (!doc.bufferViews?.length || [...(doc.extensionsRequired || []), ...(doc.extensionsUsed || [])]
    .some(name => name !== compression)) return null;
  await MeshoptDecoder.ready;
  const parts = [], fields = [];
  for (const [i, view] of doc.bufferViews.entries()) {
    const x = view.extensions?.[compression];
    const type = doc.accessors.find(a => a.bufferView === i)?.componentType;
    if (!x || x.buffer !== 0 || !types[type] || x.byteStride % types[type].BYTES_PER_ELEMENT
      || x.byteStride * x.count !== view.byteLength || Object.keys(view.extensions).length > 1) return null;
    const dest = new Uint8Array(view.byteLength), at = end + 8 + (x.byteOffset || 0);
    MeshoptDecoder.decodeGltfBuffer(dest, x.count, x.byteStride, glb.subarray(at, at + x.byteLength), x.mode, x.filter);
    const { result, format } = columns(dest, type, x.byteStride);
    parts.push(result);
    fields.push(format);
    delete view.extensions;
  }
  delete doc.extensionsRequired;
  delete doc.extensionsUsed;
  const json = Buffer.from(JSON.stringify({ doc, fields })), header = Buffer.alloc(4);
  header.writeUInt32LE(json.length);
  return gzipSync(Buffer.concat([header, json, ...parts]));
}
