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
  const callers = waiting.get(style) || [];
  waiting.delete(style);
  for (const resolve of callers) resolve(pictures || null);
}

// The pictures of one kind of leaf, or null. They are not kept: an atlas
// copies them, and the next planet's comes out of the browser's cache.
export function leafPictures(style, levels) {
  const entry = LEAVES[style];
  if (!entry || typeof Worker === 'undefined' || typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const callers = waiting.get(style);
    if (callers) { callers.push(resolve); return; }
    waiting.set(style, [resolve]);
    if (!worker) {
      worker = new Worker(new URL('./leaf-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = answer;
      worker.onerror = (event) => { for (const name of [...waiting.keys()]) answer({ data: { style: name, error: event.message || 'worker failed' } }); };
    }
    worker.postMessage({ style, url: new URL(DIRECTORY + entry.file, document.baseURI).href, cells: entry.cells.length, levels });
  });
}
