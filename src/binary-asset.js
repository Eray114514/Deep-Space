import { assetParts } from './asset-parts.js';
import { VERSION } from './version.js';

async function fetchBytes(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Asset ${path} returned ${response.status}`);
  return response.arrayBuffer();
}

// The host sends models as they are. A build packs the ones that shrink.
async function unpack(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

// Placement tables only fit the code of their own release, and the host lets a
// browser keep a .bin for hours. Never read one left from the last release.
// The parts of a build are named after their content.
export const releaseTable = path => assetParts[path] ? binaryAsset(path) : fetchBytes(`${path}?v=${VERSION}`);

export async function binaryAsset(path) {
  const parts = assetParts[path];
  if (!parts) return fetchBytes(path);
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.size, 0));
  await Promise.all(parts.map(async ({ url, offset, size, gzip }) => {
    let bytes = await fetchBytes(url);
    if (gzip) bytes = await unpack(bytes).catch(() => new ArrayBuffer(0));
    if (bytes.byteLength !== size) throw new Error(`Incomplete asset part ${url}`);
    result.set(new Uint8Array(bytes), offset);
  }));
  return result.buffer;
}
