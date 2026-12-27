import { assetParts } from './asset-parts.js';
import { VERSION } from './version.js';

const QUIET = 30000, TRIES = 4;

// One try. A line that has gone dead does not end a request by itself.
async function attempt(path, boot, size) {
  const control = new AbortController();
  let timer;
  const wait = () => { clearTimeout(timer); timer = setTimeout(() => control.abort(new Error(`Asset ${path} stopped arriving`)), QUIET); };
  let got = 0;
  wait();
  try {
    const response = await fetch(path, { signal: control.signal });
    if (!response.ok) throw Object.assign(new Error(`Asset ${path} returned ${response.status}`), { final: response.status < 500 });
    if (!size) boot?.due(size = Number(response.headers.get('content-length')) || 0);
    const counted = response.body.pipeThrough(new TransformStream({
      transform(chunk, out) { wait(); got += chunk.byteLength; boot?.got(chunk.byteLength); out.enqueue(chunk); },
    }));
    return await new Response(counted).arrayBuffer();
  } catch (error) {
    boot?.got(-got);
    throw Object.assign(control.signal.aborted ? control.signal.reason : error, { size });
  } finally { clearTimeout(timer); }
}

// Megabytes over a poor line: ask again for what was cut off, and let the
// loading card (index.html) count what arrives.
async function fetchBytes(path, size = 0) {
  const boot = globalThis.deepSpaceBoot;
  if (size) boot?.due(size);
  for (let tries = 1; ; tries++) {
    try { return await attempt(path, boot, size); }
    catch (error) {
      if (error.final || tries === TRIES) throw error;
      size = error.size;
      await new Promise(done => setTimeout(done, 1000 * tries));
    }
  }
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
  await Promise.all(parts.map(async ({ url, offset, size, sent, gzip }) => {
    let bytes = await fetchBytes(url, sent);
    if (gzip) bytes = await unpack(bytes).catch(() => new ArrayBuffer(0));
    if (bytes.byteLength !== size) throw new Error(`Incomplete asset part ${url}`);
    result.set(new Uint8Array(bytes), offset);
  }));
  return result.buffer;
}
