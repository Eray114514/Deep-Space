import { assetParts } from './asset-parts.js';

async function fetchBytes(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Asset ${path} returned ${response.status}`);
  return response.arrayBuffer();
}

export async function binaryAsset(path) {
  const parts = assetParts[path];
  if (!parts) return fetchBytes(path);
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.size, 0));
  await Promise.all(parts.map(async ({ url, offset, size }) => {
    const bytes = await fetchBytes(url);
    if (bytes.byteLength !== size) throw new Error(`Incomplete asset part ${url}`);
    result.set(new Uint8Array(bytes), offset);
  }));
  return result.buffer;
}
