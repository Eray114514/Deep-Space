import { download } from './binary-asset.js';

// One manifest per collection. Do not retain an aborted landing's promise.
export function scanManifest(section, directory, request = globalThis.fetch) {
  let pending, signal, library;
  return (options = {}) => {
    if (library) return Promise.resolve(library);
    if (pending && !signal?.aborted) return pending;
    const base = directory();
    if (!base) return Promise.resolve(null);
    signal = options.signal;
    const task = download(base + 'manifest.json', { ...options, request, cache: 'no-cache', format: 'json' })
      .then(json => {
        if (json?.[section]) library = { base, [section]: json[section], cards: json.cards, loaded: new Map() };
        return library ?? null;
      }, () => null).finally(() => { if (pending === task) pending = null; });
    return pending = task;
  };
}

// The same landing owns the prefetch and the visible field. Do not cancel
// and start it again at the boundary between the two.
export function visit(owner, planet, height) {
  if (owner.visit?.planet !== planet) {
    owner.visit?.control.abort();
    owner.preparing = owner.scanQueue = owner.visit = null;
    if (planet) {
      const control = new AbortController();
      const show = scene => scene.planet === planet && scene.altitude < height;
      owner.visit = { planet, control, options: { signal: control.signal, show } };
    }
  }
  return owner.visit?.options;
}

// A native module worker cannot start while disconnected. Let the field
// fill close cells locally and start the distance pass on this visit only.
export function startPlacement(field, start) {
  if (globalThis.navigator?.onLine !== false) return start();
  const { token, visit } = field;
  globalThis.addEventListener('online', () => {
    if (token !== field.token) return;
    start();
    field.dirty = true;
  }, { once: true, signal: visit.control.signal });
}

// Rock and plant GLBs embed several images each. Leave HTTP transfers
// parallel but don't let an entire catalogue start decoding in one task.
// Both catalogues share these slots, including during a direct landing.
const waiting = [];
let decoding = 0;

// Space out speculative GLB requests. If the player arrives first, the
// normal setPlanet path immediately claims everything still outstanding
// through the same cache. No timers survive a change of destination.
export function prepareScans(owner, set, manifest, ids, load) {
  if (!set) return;
  if (owner.preparing !== set) {
    owner.preparing = set;
    owner.scanQueue = null;
    const options = owner.visit?.options;
    manifest(options).then(lib => {
      if (lib && !options?.signal.aborted && owner.preparing === set) owner.scanQueue = { lib, ids: ids(set), next: 0 };
    });
  }
  const queue = owner.scanQueue;
  if (!queue?.ids.length || performance.now() < queue.next) return;
  queue.next = performance.now() + 38;
  load(queue.lib, queue.ids.shift(), owner.visit?.options);
}

// The cache can still accept a late download: what then becomes of what has
// stood in for it is the caller's business.
export function withinLanding(promise, ms) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ms);
    const done = value => { clearTimeout(timer); resolve(value); };
    promise.then(done, () => done(null));
  });
}

export async function loadSurfaceScan(loader, url, request = globalThis.fetch, options) {
  const bytes = await download(url, { ...options, request });
  if (decoding < 2) decoding++;
  else await new Promise(resolve => waiting.push(resolve));
  try {
    options?.signal?.throwIfAborted();
    return await loader.parseAsync(bytes, url.slice(0, url.lastIndexOf('/') + 1));
  } finally {
    if (waiting.length) waiting.shift()();
    else decoding--;
  }
}

// Every model a landing has used stays on the graphics card, for the next world
// that wants it. A tour of many worlds would gather the whole catalogue there,
// so what neither this landing nor the one before it asked for goes again.
const LANDINGS = 2;
// How long after a landing, in milliseconds: by then nothing in flight draws the last world.
export const RETIRE_AFTER = 5000;

// `parts` are what the graphics card holds of a model: textures, geometries, a material.
export function holdScan(lib, id, parts) {
  (lib.held ??= new Map()).set(id, parts.filter(Boolean));
}

// Call it once what the last world drew has been cleared away. Whoever wants one
// of these models again gets it through the same cache, as on a first visit.
export function retireScans(lib, ids) {
  if (!lib.held) return 0;
  const now = new Set(ids), [last] = lib.landings ??= [];
  if (!last || last.size !== now.size || ids.some((id) => !last.has(id))) lib.landings = [now, ...lib.landings].slice(0, LANDINGS);
  let gone = 0;
  for (const [id, parts] of lib.held) {
    if (lib.landings.some((set) => set.has(id))) continue;
    lib.held.delete(id);
    lib.loaded.delete(id);
    for (const part of parts) part.dispose();
    gone++;
  }
  return gone;
}
