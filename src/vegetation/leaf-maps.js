// The blades of the real leaves (procgen/leaf-form.js draws them): six leaves of
// a kind in two texture arrays, one for relief, translucency and outline, one
// for colour and roughness. A kind is drawn when the first plant that bears it
// comes near, a few seconds' work for a handful of threads; until then flakes
// stand for them, and wherever it cannot be done they stay. One more thread
// grows the sprigs they are on.
import * as THREE from 'three';
import { LEAF_PX, LEAF_SHAPES } from './procgen/leaf-form.js';

const THREADS = Math.min(5, Math.max(2, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 4)));
const kinds = new Map();
const NONE = { relief: null, tint: null, ready: false };
const waiting = [];
let threads = null, gardener = null;
const sprigs = new Map();

/** The mesh of one sprig (packSprig in procgen/leaf-sprig.js), or nothing until a thread has grown it. */
export function sprigOf(kind, variant, level) {
  const key = `${kind}:${variant}:${level}`;
  if (!sprigs.has(key)) {
    sprigs.set(key, null);
    if (typeof Worker !== 'undefined') (gardener ??= start((event) => {
      const { data: { kind: of, sprig, mesh, error } } = event;
      if (error) console.warn('Leaves stay pictures:', error); else sprigs.set(`${of}:${sprig.variant}:${sprig.level}`, mesh);
    })).postMessage({ kind, sprig: { variant, level } });
  }
  return sprigs.get(key);
}

function start(onmessage) {
  const thread = new Worker(new URL('./leaf-maps-worker.js', import.meta.url), { type: 'module' });
  thread.onmessage = onmessage;
  thread.onerror = (event) => console.warn('Leaves stay pictures:', event.message || 'worker failed');
  return thread;
}

function layers(data, name) {
  const texture = new THREE.DataArrayTexture(data, LEAF_PX, LEAF_PX, LEAF_SHAPES);
  texture.name = name;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

// (the next leaf goes to whichever thread is free, not to each in turn)
function give(thread) {
  const next = waiting.shift();
  if (next) thread.postMessage(next);
  thread.idle = !next;
}

function take({ target, data: { kind, individual, relief, tint, error } }) {
  give(target);
  const maps = kinds.get(kind);
  if (error || !maps) { console.warn('Leaves stay pictures:', error); return; }
  const one = LEAF_PX * LEAF_PX * 4;
  maps.drawn.relief.set(relief, individual * one);
  maps.drawn.tint.set(tint, individual * one);
  if (--maps.drawn.left) return;
  maps.relief = layers(maps.drawn.relief, `leaf relief ${kind}`);
  maps.tint = layers(maps.drawn.tint, `leaf tint ${kind}`);
  maps.drawn = null;
  maps.ready = true;
}

/** The two arrays of a kind, as far as they are here. */
export const leafMaps = (kind) => kinds.get(kind) || NONE;

/** Have the maps of a kind drawn, once. */
export function loadLeafMaps(kind) {
  if (kinds.has(kind)) return;
  const bytes = LEAF_PX * LEAF_PX * 4 * LEAF_SHAPES;
  kinds.set(kind, { ...NONE, drawn: { relief: new Uint8Array(bytes), tint: new Uint8Array(bytes), left: LEAF_SHAPES } });
  if (typeof Worker === 'undefined') return;
  threads ??= Array.from({ length: THREADS }, () => Object.assign(start(take), { idle: true }));
  for (let individual = 0; individual < LEAF_SHAPES; individual++) waiting.push({ kind, individual });
  for (const thread of threads) if (thread.idle) give(thread);
}
