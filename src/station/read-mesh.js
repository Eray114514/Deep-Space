import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { binaryAsset } from '../binary-asset.js';
import { geometryAsset } from '../geometry-pages.js';
import { geometryCatalog } from '../geometry-catalog.js';
import { meshParts } from './mesh-parts.js';

// A large assembly expands to 70 MB. Let downloads overlap, but limit
// temporary inflation buffers and release the workers after the burst.
const waiting = [];
let busy = 0;
function pump(worker) {
  if (!waiting.length || busy >= 2) {
    worker?.terminate();
    return;
  }
  const { bytes, resolve, reject } = waiting.shift();
  busy++;
  let settled = false;
  const timer = setTimeout(() => finish(null, 'station mesh timed out'), 30000);
  function finish(data, error) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    busy--;
    if (error) {
      worker?.terminate();
      reject(new Error(error));
      pump();
    } else {
      resolve(data);
      // Reuse the decoder only while the same burst has work queued.
      pump(worker);
    }
  }
  try {
    if (!worker) {
      const url = new URL('./mesh-worker.js', import.meta.url);
      url.search = new URL(import.meta.url).search;
      worker = new Worker(url, { type: 'module' });
    }
    worker.onmessage = ({ data }) => finish(data, data.error);
    worker.onerror = event => { event.preventDefault(); finish(null, event.message || 'station mesh worker'); };
    worker.onmessageerror = () => finish(null, 'station mesh transfer');
    worker.postMessage(bytes, [bytes]);
  } catch (error) { finish(null, String(error)); }
}

export async function stationAsset(path, options) {
  const parts = meshParts[path];
  if (parts && !geometryCatalog[path] && typeof Worker !== 'undefined' && typeof DecompressionStream !== 'undefined') {
    try {
      const bytes = await binaryAsset(path, parts, options);
      const { doc, views } = await new Promise((resolve, reject) => {
        waiting.push({ bytes, resolve, reject });
        pump();
      });
      const loader = new GLTFLoader().register(() => ({
        name: 'station-views',
        loadBufferView: i => Promise.resolve(views[i]),
      }));
      return { parsed: await loader.parseAsync(doc, '') };
    } catch (error) {
      options?.signal?.throwIfAborted();
      console.warn('Using original station mesh', path, String(error));
    }
  }
  return geometryAsset(path, options);
}

export async function parseStation(asset) {
  return asset.parsed ?? new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(asset.bytes ?? asset, '');
}
