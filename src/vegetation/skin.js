// The skin of a mesh worked over for what grows on it (moss-beds.js, epiphytes.js).
// It takes some tenths of a second for a great tree, so a thread does it
// (skin-worker.js) and nobody waits: until it is done the tree is bare.
import { bedArea, strewBed } from './moss-beds.js';

// The numbers of an attribute as they lie, to be sent; and as they are meant
const rawOf = (a) => a && (a.isInterleavedBufferAttribute || a.itemSize > 4
  ? { array: Float32Array.from({ length: a.count * a.itemSize }, (_, i) => a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize)), size: a.itemSize }
  : { array: a.array.slice(0, a.count * a.itemSize), size: a.itemSize, normalized: a.normalized });
function plain({ array, size, normalized }, wide) {
  const n = array.length / size, most = !normalized ? 1 : { 1: 127, 2: 32767, 4: 2147483647 }[array.BYTES_PER_ELEMENT] * (/^Uint/.test(array.constructor.name) ? 2 : 1) + (/^Uint/.test(array.constructor.name) ? 1 : 0);
  if (size === wide && !normalized && array instanceof Float32Array) return array;
  const out = new Float32Array(n * wide); for (let i = 0; i < n; i++) for (let k = 0; k < wide; k++) out[i * wide + k] = Math.max(-1e9, array[i * size + k] / most); return out;
}

const PLACES = 2200, TOP = 9.5;         // of a cloud, and metres up a tree
/**
 * Places on a mesh, spread evenly over it however its triangles lie: `at` and the way it faces, `face`, three numbers each.
 * scan: a scanned stone or log; otherwise a grown tree, of which only the bark counts.
 */
export function cloudOf({ position: P, normal: N, index: I, uv: U }, { scan = false } = {}) {
  const corners = I ? I.length : P.length / 3, sums = [], first = []; let area = 0;
  for (let t = 0; t + 2 < corners; t += 3) {
    const a = I ? I[t] : t, b = I ? I[t + 1] : t + 1, c = I ? I[t + 2] : t + 2;
    // (of a scan all but what it lays on the ground about it: rock-distance.js)
    if (U && (scan ? U[2 * a] < -50 : !(U[2 * a] < 0 && U[2 * a] >= -8 && U[2 * b] < 0 && U[2 * c] < 0))) continue;
    if (!scan && Math.min(P[3 * a + 1], P[3 * b + 1], P[3 * c + 1]) > TOP) continue;
    const ex = P[3 * b] - P[3 * a], ey = P[3 * b + 1] - P[3 * a + 1], ez = P[3 * b + 2] - P[3 * a + 2], fx = P[3 * c] - P[3 * a], fy = P[3 * c + 1] - P[3 * a + 1], fz = P[3 * c + 2] - P[3 * a + 2];
    area += 0.5 * Math.hypot(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx); sums.push(area); first.push(t);
  }
  const count = area > 0 ? PLACES : 0, at = new Float32Array(3 * count), face = new Float32Array(3 * count);
  for (let i = 0, k = 0; i < count; i++) {
    const want = (i + 0.5) / count * area; while (k < sums.length - 1 && sums[k] < want) k++;
    const t = first[k], v = [0, 1, 2].map((q) => 3 * (I ? I[t + q] : t + q)); let a = (i * 0.7548776662466927) % 1, b = (i * 0.5698402909980532) % 1; if (a + b > 1) { a = 1 - a; b = 1 - b; }
    for (let q = 0; q < 3; q++) { at[3 * i + q] = P[v[0] + q] * (1 - a - b) + P[v[1] + q] * a + P[v[2] + q] * b; face[3 * i + q] = N[v[0] + q] * (1 - a - b) + N[v[1] + q] * a + N[v[2] + q] * b; }
    const l = Math.hypot(face[3 * i], face[3 * i + 1], face[3 * i + 2]) || 1; for (let q = 0; q < 3; q++) face[3 * i + q] /= l;
  }
  return { count, at, face, area };
}

/** The work itself, wherever it is done. what: 'cloud', or 'bed' (how: as strewBed takes it, and the most places a bed may have). */
export function workSkin({ mesh, what, how }) {
  const skin = { position: plain(mesh.position, 3), normal: plain(mesh.normal, 3), uv: mesh.uv && plain(mesh.uv, 2), index: mesh.index };
  if (what === 'cloud') return cloudOf(skin, how);
  const per = Math.min(how.per, how.most / Math.max(1e-3, bedArea(skin, how))), work = strewBed(skin, { ...how, per });
  let step; do step = work.next(); while (!step.done); return step.value;
}

const waiting = new Map(); let thread = null, asked = 0;
function openThread() {
  if (thread !== null || typeof Worker === 'undefined') return thread;
  try {
    thread = new Worker(new URL('./skin-worker.js', import.meta.url), { type: 'module' });
    thread.onmessage = ({ data }) => { const wait = waiting.get(data.asked); waiting.delete(data.asked); wait?.resolve(data.done); };
    // (one that cannot run leaves the work to whoever asked)
    thread.onerror = thread.onmessageerror = () => { thread?.terminate(); thread = false; for (const { job, resolve } of waiting.values()) resolve(workSkin(job)); waiting.clear(); };
  } catch { thread = false; }
  return thread;
}

/** @returns {Promise} of what workSkin makes of the mesh */
export function askSkin(geometry, what, how) {
  const { position, normal, uv } = geometry.attributes, job = { what, how, mesh: { position: rawOf(position), normal: rawOf(normal), uv: rawOf(uv), index: geometry.index?.array.slice() ?? null } }, worker = openThread();
  if (!worker) return Promise.resolve().then(() => workSkin(job));
  return new Promise((resolve) => { waiting.set(++asked, { resolve, job }); worker.postMessage({ asked, job }); });
}
