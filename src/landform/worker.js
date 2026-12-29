import { buildLandform, gridFor } from './build.js';

// Only a published worker has a release key. Keep four opening requests,
// at most 4 × 6 faces × 512² nodes × 6 bytes, across all releases combined.
// Position in the queue is a storage slot, never the identity of a map.
const release = new URL(import.meta.url).searchParams.get('v');
const slots = 4;
const fields = { bed: Int16Array, steep: Uint8Array, width: Uint8Array, flow: Uint8Array, moist: Int8Array };

function matches(map, spec) {
  const n = gridFor(spec.R);
  return map?.version === 1 && map.n === n && map.m === n && map.R === spec.R && Number.isInteger(map.salt)
    && Object.entries(fields).every(([name, Type]) => map[name] instanceof Type && map[name].length === 6 * n * n);
}

// The threads of an isolated page read one map between them, and a database
// takes no shared memory: what goes in and what comes out is copied.
function withStorage(map, Storage) {
  const copy = { ...map };
  for (const [name, Type] of Object.entries(fields)) {
    copy[name] = new Type(new Storage(map[name].byteLength));
    copy[name].set(map[name]);
  }
  return copy;
}

// A blocked upgrade, full disk or private browsing must never hold up a
// world. Close each connection as soon as its last transaction is queued.
function read(slot) {
  return new Promise(resolve => {
    let db, done = false;
    const finish = result => {
      if (done) { db?.close(); return; }
      done = true;
      clearTimeout(timer);
      if (!result) db?.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), 300);
    try {
      const open = indexedDB.open('deep-space-landform', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('maps');
      open.onerror = open.onblocked = () => finish(null);
      open.onsuccess = () => {
        db = open.result;
        if (done) { db.close(); return; }
        try {
          const fetch = db.transaction('maps').objectStore('maps').get(slot);
          fetch.onerror = () => finish(null);
          fetch.onsuccess = () => finish({ db, record: fetch.result });
        } catch { finish(null); }
      };
    } catch { finish(null); }
  });
}

function send(id, spec, cache) {
  const key = JSON.stringify([release, spec]);
  const hit = cache?.record?.key === key && matches(cache.record.map, spec);
  const shared = globalThis.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
  const map = !hit ? buildLandform(spec) : shared ? withStorage(cache.record.map, SharedArrayBuffer) : cache.record.map;
  if (cache) {
    try {
      // put takes its structured snapshot before the buffers are transferred.
      if (!hit) cache.db.transaction('maps', 'readwrite').objectStore('maps')
        .put({ key, map: shared ? withStorage(map, ArrayBuffer) : map }, id);
    } catch { /* the freshly solved map still belongs to the game */ }
    finally { cache.db.close(); }
  }
  self.postMessage({ id, map }, Object.keys(fields).map(name => map[name].buffer)
    .filter(buffer => buffer instanceof ArrayBuffer));
}

self.onmessage = ({ data: { id, spec } }) => {
  if (!release || id < 1 || id > slots || spec.size !== undefined) return send(id, spec);
  // Keep the worker error event on solver failure so the caller can fall
  // back to a synchronous map even after an asynchronous cache lookup.
  read(id).then(cache => send(id, spec, cache)).catch(error => {
    setTimeout(() => { throw error; }, 0);
  });
};
