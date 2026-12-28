// The blades of the real leaves (procgen/leaf-form.js draws them): six leaves of
// a kind in two texture arrays, one for relief, translucency and outline, one
// for colour and roughness. A kind is drawn when the first plant that bears it
// comes near: small first, a tenth of the work, and at full size when every kind
// that is wanted has its small one. A slow machine takes a minute over a rainforest,
// and the flakes that stand for the leaves till then are shards of glass to an eye
// among them. Where it cannot be done they stay. Two more threads grow the sprigs.
//
// What an eye among the leaves waits for goes before the rest: first the small maps
// of those kinds, then their sprigs, and the large maps when no such sprig is wanting.
import * as THREE from 'three';
import { LEAF_PX, LEAF_SHAPES } from './procgen/leaf-form.js';

const THREADS = Math.min(5, Math.max(2, Math.floor((globalThis.navigator?.hardwareConcurrency || 4) / 4)));
const kinds = new Map();
const NONE = { relief: null, tint: null, ready: false };
const waiting = [], given = [];
const LATE = 3000;     // ms
const DRAFT = 128;     // texels across the small one
let threads = null;
const sprigs = new Map(), wanted = new Map();
const GARDENERS = 2, AHEAD = 3;      // sprigs with a thread at a time: it is answered once a frame
const gardeners = [];
let asked = 0;

/**
 * The mesh of one sprig (packSprig in procgen/leaf-sprig.js), or nothing until a thread has grown it.
 * soon: 2 for a plant that the eye is in or beside, 1 for one in reach, 0 for any other.
 */
export function sprigOf(kind, variant, level, soon = 0) {
  const key = `${kind}:${variant}:${level}`, sprig = sprigs.get(key);
  if (sprig) return sprig;
  if (sprig === undefined) {
    sprigs.set(key, null);
    if (typeof Worker !== 'undefined') wanted.set(key, { kind, sprig: { variant, level }, soon, asked: 0, at: 0 });
  }
  const one = wanted.get(key);
  if (!one) return null;
  // (a plant in reach asks in every frame, and may be of one kind with another further off)
  const now = performance.now();
  if (soon >= one.soon || now - one.at > 500) Object.assign(one, { soon, at: now, asked: ++asked });
  grow(variant % GARDENERS);
  return null;
}

function gardenerOf(own) {
  if (gardeners[own]) return gardeners[own];
  const gardener = gardeners[own] = { busy: 0 };
  gardener.thread = start(({ data: { kind, sprig, mesh, error } }) => {
    if (error) console.warn('Leaves stay pictures:', error); else sprigs.set(`${kind}:${sprig.variant}:${sprig.level}`, mesh);
    gardener.busy--;
    grow(own);
    wake();
  });
  return gardener;
}

/** Have the threads up before there is a leaf to draw: while a landscape is being built one may take a minute to start. */
export function openLeafThreads() {
  if (typeof Worker === 'undefined') return;
  for (let own = 0; own < GARDENERS; own++) gardenerOf(own);
  threads ??= Array.from({ length: THREADS }, () => Object.assign(start(take), { idle: true }));
}

// A wood asks for some hundreds at once, for plants at any distance. Each thread
// has its own variants of all kinds, as it keeps what it grew for the other levels.
// The coarse levels go first: they are cheap, and stand for the finer until those come.
function grow(own) {
  const gardener = gardenerOf(own);
  while (gardener.busy < AHEAD) {
    let next = null, key = '';
    for (const [name, one] of wanted) if (one.sprig.variant % GARDENERS === own && (!next || (one.soon - next.soon || one.sprig.level - next.sprig.level || one.asked - next.asked) > 0)) { next = one; key = name; }
    if (!next) return;
    wanted.delete(key);
    gardener.busy++;
    gardener.thread.postMessage({ kind: next.kind, sprig: next.sprig });
  }
}

// Whether the eye waits for a sprig
function pressing() {
  const now = performance.now();
  for (const { soon, at } of wanted.values()) if (soon > 1 && now - at < 1000) return true;
  return false;
}

function start(onmessage) {
  const thread = new Worker(new URL('./leaf-maps-worker.js', import.meta.url), { type: 'module' });
  thread.onmessage = onmessage;
  thread.onerror = (event) => console.warn('Leaves stay pictures:', event.message || 'worker failed');
  return thread;
}

function layers(data, name, size) {
  const texture = new THREE.DataArrayTexture(data, size, size, LEAF_SHAPES);
  texture.name = name;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

// The next leaf goes to whichever thread is free, not to each in turn. A thread
// can take half a minute to start while a landscape is being built: a leaf it
// has not given back by then is drawn by one that is up, whoever is first.
function give(thread) {
  const now = performance.now(), late = given.find((leaf) => !leaf.again && !leaf.thread.up && now - leaf.at > LATE), next = late || choose();
  thread.idle = !next;
  if (!next) return;
  if (late) late.again = true; else given.push(Object.assign(next, { at: now, thread }));
  thread.postMessage({ kind: next.kind, individual: next.individual, size: next.size });
}

// (small ones first, and of each size those of the kinds about the eye)
function choose() {
  let best = -1, least = 4;
  for (let i = 0; i < waiting.length && least; i++) {
    const rank = 2 * Number(waiting[i].size !== DRAFT) + Number(!kinds.get(waiting[i].kind).near);
    if (rank < least) { least = rank; best = i; }
  }
  return best < 0 || (least && pressing()) ? null : waiting.splice(best, 1)[0];
}

function wake() {
  for (const thread of threads || []) if (thread.idle) give(thread);
}

function take({ target, data: { kind, individual, size, relief, tint, error } }) {
  const one = given.findIndex((leaf) => leaf.kind === kind && leaf.individual === individual && leaf.size === size), maps = kinds.get(kind);
  if (one >= 0) given.splice(one, 1);
  target.up = true;
  give(target);
  if (one < 0) return;
  if (error || !maps) { console.warn('Leaves stay pictures:', error); return; }
  const drawn = maps.drawn.get(size), bytes = size * size * 4;
  drawn.relief.set(relief, individual * bytes);
  drawn.tint.set(tint, individual * bytes);
  if (--drawn.left) return;
  maps.drawn.delete(size);
  if (size < maps.size) return;
  const former = [maps.relief, maps.tint];
  maps.relief = layers(drawn.relief, `leaf relief ${kind}`, size);
  maps.tint = layers(drawn.tint, `leaf tint ${kind}`, size);
  maps.size = size;
  maps.ready = true;
  // (what is being drawn may hold them still)
  if (former[0]) setTimeout(() => former.forEach((texture) => texture.dispose()), 1000);
}

/** The two arrays of a kind, as far as they are here. */
export const leafMaps = (kind) => kinds.get(kind) || NONE;

/** Have the maps of a kind drawn, once; near: for a plant that the eye is in or beside. */
export function loadLeafMaps(kind, near = false) {
  const here = kinds.get(kind);
  if (here) {
    if (near && !here.near) { here.near = true; wake(); }
    return;
  }
  const sheet = (size) => [size, { relief: new Uint8Array(size * size * 4 * LEAF_SHAPES), tint: new Uint8Array(size * size * 4 * LEAF_SHAPES), left: LEAF_SHAPES }];
  kinds.set(kind, { ...NONE, near, size: 0, drawn: new Map([DRAFT, LEAF_PX].map(sheet)) });
  if (typeof Worker === 'undefined') return;
  openLeafThreads();
  for (const size of [DRAFT, LEAF_PX]) for (let individual = 0; individual < LEAF_SHAPES; individual++) waiting.push({ kind, individual, size });
  wake();
}
