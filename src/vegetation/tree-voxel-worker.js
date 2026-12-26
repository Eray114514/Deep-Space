// Bakes plants to voxels off the main thread and keeps them in the browser, by what
// they were baked from: whoever comes back to a world finds its woods ready.
import { bakeVoxels } from '../webgpu/world/voxel-bake.js';

const BAKER = 3;       // counts up when bakeVoxels makes something else of the same mesh
const KEPT = 200;      // plants, the newest: some 200 MB

const opened = new Promise((resolve) => {
  try {
    const request = indexedDB.open('deepspace.voxels', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('plants', { keyPath: 'name' }).createIndex('made', 'made');
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(null);
  } catch { resolve(null); }
});
const answer = (request) => new Promise((resolve) => { request.onsuccess = () => resolve(request.result); request.onerror = () => resolve(null); });

function nameOf(arrays, rest) {
  let a = 0x811c9dc5, b = 0x9e3779b9, words = 0;
  for (const array of arrays) {
    const { buffer, byteLength } = array.byteOffset % 4 ? array.slice() : array, own = new Uint32Array(buffer, array.byteOffset % 4 ? 0 : array.byteOffset, byteLength >> 2); words += own.length;
    for (let i = 0; i < own.length; i++) { a = Math.imul(a ^ own[i], 0x01000193); b = Math.imul(b ^ own[i], 0x85ebca6b); b = b << 13 | b >>> 19; }
  }
  return [BAKER, words, a >>> 0, b >>> 0, rest].join('/');
}

async function recall(name) {
  const db = await opened; if (!db) return null;
  try { return (await answer(db.transaction('plants').objectStore('plants').get(name)))?.baked ?? null; } catch { return null; }
}
async function keep(name, baked) {
  const db = await opened; if (!db) return;
  try {
    const plants = db.transaction('plants', 'readwrite').objectStore('plants'); plants.put({ name, made: Date.now(), baked });
    const old = (await answer(plants.count())) - KEPT; if (old <= 0) return;
    let left = old; const walk = plants.index('made').openKeyCursor(); walk.onsuccess = () => { const { result } = walk; if (!result || left-- <= 0) return; plants.delete(result.primaryKey); result.continue(); };
  } catch { /* no room: it is baked again next time */ }
}

self.onmessage = async ({ data: { id, rough = false, mesh, leaves, options } }) => {
  const started = performance.now();
  // (what is wanted at once is not looked for: it would take as long to find)
  if (rough) { const baked = bakeVoxels(mesh, leaves, options); self.postMessage({ id, rough, baked, kept: false, ms: performance.now() - started }, [baked.records.buffer, baked.bounds.buffer]); return; }
  const name = nameOf([mesh.position, mesh.normal, mesh.uv, mesh.color, mesh.index, leaves.data], JSON.stringify(options));
  let baked = await recall(name); const kept = Boolean(baked); if (!kept) baked = bakeVoxels(mesh, leaves, options);
  if (!kept) await keep(name, baked);
  self.postMessage({ id, baked, kept, ms: performance.now() - started }, [baked.records.buffer, baked.bounds.buffer]);
};
