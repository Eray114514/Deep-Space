import { decodeGeometryPage } from './geometry-page-codec.js';

self.onmessage = async ({ data }) => {
  try {
    const { MeshoptDecoder } = await import(data.decoder);
    await MeshoptDecoder.ready;
    const fields = decodeGeometryPage(data.bytes, data.layout, MeshoptDecoder, data.base);
    self.postMessage({ fields }, Object.values(fields).map(f => f.array.buffer));
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
