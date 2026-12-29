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
function pump() {
  if (!waiting.length || busy >= 2) return;
  const { bytes, resolve, reject } = waiting.shift();
  busy++;
  let worker;
  const timer = setTimeout(() => finish(null, 'station mesh timed out'), 30000);
  function finish(data, error) {
    clearTimeout(timer);
    worker?.terminate();
    busy--;
    if (error) reject(new Error(error));
    else resolve(data);
    pump();
  }
  try {
    worker = new Worker(new URL('./mesh-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => finish(data, data.error);
    worker.onerror = event => { event.preventDefault(); finish(null, event.message || 'station mesh worker'); };
    worker.onmessageerror = () => finish(null, 'station mesh transfer');
    worker.postMessage(bytes, [bytes]);
  } catch (error) { finish(null, String(error)); }
}

export async function stationAsset(path) {
  const parts = meshParts[path];
  if (parts && !geometryCatalog[path] && typeof Worker !== 'undefined' && typeof DecompressionStream !== 'undefined') {
    try {
      const bytes = await binaryAsset(path, parts);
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
      console.warn('Using original station mesh', path, String(error));
    }
  }
  return geometryAsset(path);
}

export async function parseStation(asset) {
  return asset.parsed ?? new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(asset.bytes ?? asset, '');
}
