// One in-flight manifest per scan collection. Long shader compilation or a
// network interruption during landing can consume the first timeout. A
// failed optional download must not disable every subsequent landing.
export function scanManifest(section, directory, request = globalThis.fetch) {
  let pending;
  const load = async (base) => {
    for (const timeout of [8000, 20000]) {
      try {
        const response = await request(base + 'manifest.json', {
          cache: 'no-cache', signal: AbortSignal.timeout(timeout),
        });
        if (response.status === 408 || response.status >= 500) continue;
        if (!response.ok) return null;
        const json = await response.json();
        return json?.[section] ? { base, [section]: json[section], loaded: new Map() } : null;
      } catch (error) {
        if (error instanceof SyntaxError) return null;
      }
    }
    return null;
  };
  return () => {
    if (pending) return pending;
    const base = directory();
    if (!base) return Promise.resolve(null);
    pending = load(base).then(library => {
      if (!library) pending = null;
      return library;
    });
    return pending;
  };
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
    manifest().then(lib => {
      if (lib && owner.preparing === set) owner.scanQueue = { lib, ids: ids(set), next: 0 };
    });
  }
  const queue = owner.scanQueue;
  if (!queue?.ids.length || performance.now() < queue.next) return;
  queue.next = performance.now() + 38;
  load(queue.lib, queue.ids.shift());
}

// The cache can still accept a late download. The current landing commits
// to one representation and is never repopulated by the timed-out promise.
export function withinLanding(promise, ms) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ms);
    const done = value => { clearTimeout(timer); resolve(value); };
    promise.then(done, () => done(null));
  });
}

export async function loadSurfaceScan(loader, url, request = globalThis.fetch) {
  const response = await request(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error('Surface scan HTTP ' + response.status);
  const bytes = await response.arrayBuffer();
  if (decoding < 2) decoding++;
  else await new Promise(resolve => waiting.push(resolve));
  try {
    return await loader.parseAsync(bytes, url.slice(0, url.lastIndexOf('/') + 1));
  } finally {
    if (waiting.length) waiting.shift()();
    else decoding--;
  }
}
