import { assetParts } from './asset-parts.js';
import { VERSION } from './version.js';

// The same queue serves the page and the pictures it sends to decoders.
// A retry has no slot until its delay expires. No frame-loop polling.
const LIMIT = 16, QUIET = 30000;
const jobs = new Set(), queue = [], sites = new Map();
let active = 0, serial = 0, view = { altitude: Infinity };
const visible = (job, scene = view) => typeof job.show === 'function' ? job.show(scene) : job.show;
const rank = job => visible(job) ? 2 : job.priority === 'low' ? 0 : 1;

function pump() {
  while (active < LIMIT && queue.length) {
    let best = 0;
    for (let i = 1; i < queue.length; i++) if (rank(queue[i]) > rank(queue[best])) best = i;
    const job = queue.splice(best, 1)[0];
    active++;
    run(job).finally(() => { active--; pump(); });
  }
}

function enqueue(job) {
  clearTimeout(job.timer);
  job.timer = null;
  queue.push(job);
  pump();
}

function finish(job, error, result) {
  jobs.delete(job);
  job.signal?.removeEventListener('abort', job.cancel);
  if (error) job.reject(error);
  else job.resolve(result);
}

globalThis.addEventListener?.('online', () => {
  for (const job of jobs) if (job.timer != null) enqueue(job);
});
globalThis.addEventListener?.('offline', () => {
  for (const job of jobs) job.control?.abort();
});

async function run(job) {
  job.started = true;
  const { url, boot, cache, priority, request, format, site } = job;
  const control = job.control = new AbortController();
  let timer;
  const wait = () => {
    clearTimeout(timer);
    const before = site.progress;
    timer = setTimeout(() => {
      // The browser may still be queuing this request behind other files
      // on the same connection. Once started, each body has its own clock.
      if (!job.got && before !== site.progress) return wait();
      control.abort(new Error('Asset stopped arriving: ' + url));
    }, QUIET);
  };
  job.got = 0;
  wait();
  try {
    const response = await request(url, { signal: control.signal, cache, priority });
    site.progress++;
    if (!response.ok) {
      const status = response.status;
      response.body?.cancel().catch(() => {});
      throw Object.assign(new Error('Asset ' + url + ' returned ' + status), {
        status, final: status < 500 && ![408, 425, 429].includes(status),
      });
    }
    if (!job.size && !response.headers?.get('content-encoding')) {
      job.size = Number(response.headers?.get('content-length')) || 0;
      if (job.size) boot?.due(job.size);
    }
    let body = response;
    if (response.body) {
      const stream = response.body.pipeThrough(new TransformStream({
        transform(chunk, out) {
          if (chunk.byteLength) {
            site.progress++;
            wait();
            job.got += chunk.byteLength;
            job.failures = 0;
            boot?.got(chunk.byteLength);
          }
          out.enqueue(chunk);
        },
      }), { signal: control.signal });
      body = new Response(stream, { headers: response.headers });
    }
    const result = await body[format]();
    control.signal.throwIfAborted();
    finish(job, null, result);
  } catch (error) {
    boot?.got(-job.got);
    job.got = 0;
    if (job.signal?.aborted || error.final || error instanceof SyntaxError || error.cause?.code === 'ERR_INVALID_URL') {
      finish(job, job.signal?.reason ?? error);
      return;
    }
    job.failures++;
    // Three failures mean a lost connection only if the site has sent
    // nothing in between. HTTP responses prove connectivity, and a local
    // timeout can be browser contention with a native module or worker.
    job.losses = error.status || control.signal.aborted ? 0 : job.last === site.progress ? job.losses + 1 : 1;
    job.last = site.progress;
    const delay = Math.min(15000, 1000 * 2 ** Math.min(4, job.failures - 1));
    job.timer = setTimeout(() => enqueue(job), delay * (1 + (job.id % 17) / 80));
  } finally {
    clearTimeout(timer);
    job.control = null;
  }
}

// show can follow visibility after a speculative request has started. Keep
// compressed transfers out of the byte estimate unless their size is known.
export function download(url, { signal, priority = 'auto', cache = 'default', show = true,
  format = 'arrayBuffer', request = globalThis.fetch, size = 0, boot } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const origin = new URL(url, globalThis.location?.href ?? 'http://localhost/').origin;
    const external = globalThis.location && origin !== location.origin;
    let site = sites.get(origin);
    if (!site) sites.set(origin, site = { progress: 0 });
    const job = { url, id: ++serial, signal, priority, cache, request, show, format, size, boot, external, site,
      resolve, reject, failures: 0, got: 0 };
    job.cancel = () => {
      if (job.control) return job.control.abort(signal.reason);
      clearTimeout(job.timer);
      const index = queue.indexOf(job);
      if (index >= 0) queue.splice(index, 1);
      finish(job, signal.reason);
    };
    signal?.addEventListener('abort', job.cancel, { once: true });
    if (size) boot?.due(size);
    jobs.add(job);
    enqueue(job);
  });
}

// Different samplers on one panel still need just one image. Share the
// transfer and decode, then let the materials own the pixels.
const images = new Map();
async function decodeImage(url, entry) {
  const blob = await download(url, {
    format: 'blob', signal: entry.control.signal,
    show: scene => {
      for (const user of entry.users) if (visible(user, scene)) return true;
      return false;
    },
  });
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  try { await image.decode(); return image; }
  finally { URL.revokeObjectURL(image.src); }
}

export function loadImage(url, { signal, show = true } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const user = { show };
  let entry = images.get(url);
  const cached = entry?.image?.deref();
  if (cached) return Promise.resolve(cached);
  if (!entry?.users) {
    entry = { control: new AbortController(), users: new Set([user]) };
    images.set(url, entry);
    entry.task = decodeImage(url, entry).then(image => {
      if (images.get(url) === entry) images.set(url, { image: new WeakRef(image) });
      return image;
    }, error => {
      if (images.get(url) === entry) images.delete(url);
      throw error;
    });
  } else entry.users.add(user);
  if (!signal) return entry.task;
  return new Promise((resolve, reject) => {
    const cancel = () => {
      entry.users.delete(user);
      if (!entry.users.size && images.get(url) === entry) {
        images.delete(url);
        entry.control.abort();
      }
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    entry.task.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

// Preserve the texture object already bound to the material and its samplers.
export function textureLoader(Texture, options) {
  return {
    load(url, ready) {
      const texture = new Texture();
      const controller = new AbortController();
      const cancel = () => controller.abort();
      texture.addEventListener('dispose', cancel);
      const signal = options?.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
      loadImage(url, { ...options, signal }).then(image => {
        if (signal.aborted) return;
        texture.image = image;
        texture.needsUpdate = true;
        ready?.(texture);
      }, error => {
        if (!signal.aborted) console.warn('Texture unavailable:', url, error);
      }).finally(() => texture.removeEventListener('dispose', cancel));
      return texture;
    },
  };
}

// Keep the URL of a healthy module, including its release version. A failed
// import is cached by URL. Check its HTTP status before trying a fresh URL.
export async function lazyModule(path, options) {
  const url = new URL(path);
  for (let attempt = 0; ; attempt++) {
    options?.signal?.throwIfAborted();
    try { return await import(url.href); }
    catch (error) {
      if (!(error instanceof TypeError) || !/fetch|import|module|network/i.test(error.message)) throw error;
      await download(path, options);
      url.searchParams.set('retry', attempt + 1);
    }
  }
}

// Read only twice a second. Elapsed time is time in sight, not time since
// prefetch. A succession of short, healthy transfers never counts as slow.
export class NetworkWatch {
  constructor() {
    this.state = 'ok';
    this.until = 0;
  }

  // A suspended page or a long shader compilation can hold both the UI
  // and a completed fetch. Count time observed by the half-second poll.
  elapsed(at = performance.now()) {
    this.time = (this.time ?? 0) + Math.min(750, at - (this.at ?? at));
    this.at = at;
    return this.time;
  }

  sample(scene, now = this.elapsed(), online = globalThis.navigator?.onLine !== false) {
    view = scene;
    let oldest = now, waiting = 0, failed = false, partial = false, known = true, left = 0;
    for (const job of jobs) {
      if (!scene.playing || !job.started || !visible(job)) { job.since = null; continue; }
      job.since ??= now;
      oldest = Math.min(oldest, job.since);
      waiting++;
      if (job.losses >= 3 && !job.external && job.last === job.site.progress) failed = true;
      if (job.external && (job.failures || now - job.since >= 8000)) partial = true;
      if (!job.size || job.got > job.size) known = false;
      left += job.size - job.got;
    }
    if (!scene.playing) {
      this.state = 'ok';
      this.until = 0;
    } else if (waiting && (!online || failed) && now - oldest >= 1000) {
      this.state = 'offline';
      this.until = now + 1200;
    } else if (this.state === 'offline' && now >= this.until) {
      this.state = online ? 'back' : 'ok';
      this.until = now + 3600;
    } else if (now >= this.until) {
      this.state = waiting && (this.state === 'slow' || now - oldest >= 8000) ? 'slow' : 'ok';
      if (this.state === 'slow') this.until = now + 1000;
    }
    return { state: this.state, partial, remaining: known && left > 0 ? Math.ceil(left / 1e6) : null };
  }
}

const fetchBytes = (path, size, options) => download(path, { ...options, size, boot: globalThis.deepSpaceBoot });


// The host sends models as they are. A build packs the ones that shrink.
async function unpack(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

// Placement tables only fit the code of their own release, and the host lets a
// browser keep a .bin for hours. Never read one left from the last release.
// The parts of a build are named after their content.
export const releaseTable = (path, options) => assetParts[path] ? binaryAsset(path, undefined, options) : fetchBytes(`${path}?v=${VERSION}`, 0, options);

export async function binaryAsset(path, parts = assetParts[path], options) {
  if (!parts) return fetchBytes(path, 0, options);
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.size, 0));
  const group = new AbortController();
  const signal = options?.signal ? AbortSignal.any([options.signal, group.signal]) : group.signal;
  await Promise.all(parts.map(async ({ url, offset, size, sent, gzip }) => {
    let bytes = await fetchBytes(url, sent, { ...options, signal });
    if (gzip) bytes = await unpack(bytes).catch(() => new ArrayBuffer(0));
    if (bytes.byteLength !== size) throw new Error(`Incomplete asset part ${url}`);
    result.set(new Uint8Array(bytes), offset);
  })).catch(error => { group.abort(); throw error; });
  return result.buffer;
}
