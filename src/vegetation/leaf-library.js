// Fetches the sprig pictures of ./leaf-catalog.js and hands them out decoded,
// with their mip levels (./leaf-worker.js). Trees are grown from the catalog
// alone and wear a coarse stand-in until the pictures are here
// (./tree-atlas.js), so nothing waits for them; without them (Node, a file
// that cannot be fetched) the stand-in stays.
import { LEAVES } from './leaf-catalog.js';

const DIRECTORY = '/assets/surfaces/leaf/';
export const leafLibrary = { status: { loaded: [], errors: [] } };

let worker = null;
const waiting = new Map();       // style -> the callers waiting for it

function answer({ data: { style, pictures, error } }) {
  const { status } = leafLibrary;
  if (error) {
    status.errors.push(error);
    console.warn('leaves: trees keep their stand-in pictures', error);
  } else if (!status.loaded.includes(style)) status.loaded.push(style);
  const job = waiting.get(style);
  waiting.delete(style);
  for (const caller of job.callers) caller.resolve(pictures || null);
}

async function fetchSheet(style, entry, levels, job) {
  try {
    // Nursery workers also grow this tree. Only the page asks for its
    // pictures, and it already has the download queue.
    const { download } = await import('../binary-asset.js');
    const blob = await download(DIRECTORY + entry.file, {
      signal: job.control.signal,
      format: 'blob',
      show: scene => scene.altitude < 2400 && job.callers.some(caller => caller.visible()),
    });
    if (waiting.get(style) !== job) return;
    if (!worker) {
      worker = new Worker(new URL('./leaf-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = answer;
      worker.onerror = event => {
        worker.terminate();
        worker = null;
        for (const [name, pending] of waiting) {
          if (pending.sent) answer({ data: { style: name, error: event.message || 'worker failed' } });
        }
      };
    }
    job.sent = true;
    worker.postMessage({ style, blob, cells: entry.cells.length, levels });
  } catch (error) {
    if (waiting.get(style) === job) answer({ data: { style, error: String(error) } });
  }
}

// The pictures of one kind of leaf, or null. They are not kept: an atlas
// copies them, and the next planet's comes out of the browser's cache.
export function leafPictures(style, levels, signal, visible = () => true) {
  const entry = LEAVES[style];
  if (!entry || typeof Worker === 'undefined' || typeof document === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let job = waiting.get(style);
    if (!job) waiting.set(style, job = { callers: [], control: new AbortController() });
    const cancel = () => {
      job.callers.splice(job.callers.indexOf(caller), 1);
      if (!job.callers.length && !job.sent) {
        waiting.delete(style);
        job.control.abort();
      }
      resolve(null);
    };
    const caller = { visible, resolve: value => { signal?.removeEventListener('abort', cancel); resolve(value); } };
    signal?.addEventListener('abort', cancel, { once: true });
    job.callers.push(caller);
    if (job.callers.length === 1 && !job.sent) fetchSheet(style, entry, levels, job);
  });
}
